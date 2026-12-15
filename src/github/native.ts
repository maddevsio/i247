import { githubReadTimeoutMs } from './transport-limits.ts';
import * as child from 'node:child_process';
type ExecOptions = child.ExecFileSyncOptionsWithStringEncoding;
type SpawnOptions = child.SpawnSyncOptionsWithStringEncoding;
import { withGithubRequest } from './limits.ts';
import { githubRequest } from './request.ts';
import { countGithubCall, githubEnvironment } from './accounting.ts';

function request<T>(command: string, args: readonly string[], options: { input?: unknown; timeout?: number }, action: (args: readonly string[]) => T) {
  if (command !== 'gh') return action(args);
  return withGithubRequest(githubRequest(args, String(options.input ?? '')), options.timeout ?? githubReadTimeoutMs, () => {
    const entry = countGithubCall(command, args, String(options.input ?? ''));
    const result = action(args);
    if (entry) entry.outcome = 'completed';
    return result;
  });
}

/** Sole process boundary, also usable by Node's pre-install TypeScript entry point. */
export const githubNativeExec = (command: string, args: readonly string[], options: ExecOptions) =>
  includedRequest(command, args, options, actual => child.execFileSync(command, actual, githubOptions(command, options)));
export const githubNativeSpawn = (command: string, args: readonly string[], options: SpawnOptions) =>
  includedRequest(command, args, options, actual => child.spawnSync(command, actual, githubOptions(command, options)));
export function githubNativeDownload(url: URL) {
  countGithubCall('gh', ['download']);
  return fetch(url, { signal: AbortSignal.timeout(githubReadTimeoutMs) });
}

function githubOptions<T extends { env?: NodeJS.ProcessEnv }>(command: string, options: T): T {
  const env = command === 'gh' ? githubEnvironment(options.env) : options.env;
  return env === options.env ? options : { ...options, env };
}

function includedRequest<T>(command: string, args: readonly string[], options: { input?: unknown; timeout?: number }, action: (args: readonly string[]) => T): T {
  const include = command === 'gh' && args[0] === 'api' && !args.includes('--include');
  const value = request(command, include ? [...args, '--include'] : args, options, action);
  if (!include) return value;
  const strip = (text: string) => text.replace(/^HTTP[^\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n/gm, '');
  if (typeof value === 'string') return strip(value) as T;
  const result = value as { stdout?: unknown; status?: number };
  if (result.status === 0 && typeof result.stdout === 'string') result.stdout = strip(result.stdout);
  return value;
}

type Reply = { status: number; stdout: string; stderr: string };
/** The batch caller holds and accounts for all admissions; this child only runs their reads. */
export function githubNativeParallelReads(paths: string[]) {
  return Promise.all(paths.map(path => new Promise<Reply>(resolve => {
    child.execFile('gh', ['api', '--hostname', 'github.com', path, '--include'], { encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: 1048576, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      resolve({ status: error ? 1 : 0, stdout, stderr });
    });
  })));
}

export async function githubAppRequest(path: string, credential: string, payload?: object) {
  const reply = await fetch(`https://api.github.com/${path}`, {
    method: payload ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(githubReadTimeoutMs),
    headers: { authorization: `Bearer ${credential}`, accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!reply.ok) throw new Error();
  return reply.json() as Promise<unknown>;
}
