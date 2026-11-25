import { githubReadTimeoutMs } from './transport-limits.ts';
import * as child from 'node:child_process';
type ExecOptions = child.ExecFileSyncOptionsWithStringEncoding;
type SpawnOptions = child.SpawnSyncOptionsWithStringEncoding;
import { withGithubRequest } from './github-limits.ts';
import { githubRequest } from './github-request.ts';
import { countGithubCall } from './github-accounting.ts';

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
  includedRequest(command, args, options, actual => child.execFileSync(command, actual, options));
export const githubNativeSpawn = (command: string, args: readonly string[], options: SpawnOptions) =>
  includedRequest(command, args, options, actual => child.spawnSync(command, actual, options));
export function githubNativeDownload(url: URL) {
  countGithubCall('gh', ['download']);
  return fetch(url, { signal: AbortSignal.timeout(githubReadTimeoutMs) });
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

/** Absence requires GitHub's explicit HTTP 404. */
export function githubNotFound(error: unknown) {
  return error instanceof Error && 'stderr' in error && /\(HTTP 404\)/.test(String(error.stderr));
}
