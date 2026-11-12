import * as child from 'node:child_process';
type ExecOptions = child.ExecFileSyncOptionsWithStringEncoding;
type SpawnOptions = child.SpawnSyncOptionsWithStringEncoding;
import { withGithubRequest } from './github-limits.ts';
import { githubRequest } from './github-request.ts';
import { countGithubCall } from './github-accounting.ts';

function request<T>(command: string, args: readonly string[], options: { input?: unknown; timeout?: number }, action: () => T) {
  if (command !== 'gh') return action();
  return withGithubRequest(githubRequest(args, String(options.input ?? '')), options.timeout ?? 30000, () => {
    countGithubCall(command, args, String(options.input ?? ''));
    return action();
  });
}

/** Sole process boundary, also usable by Node's pre-install TypeScript entry point. */
export const githubNativeExec = (command: string, args: readonly string[], options: ExecOptions) =>
  request(command, args, options, () => child.execFileSync(command, args, options));
export const githubNativeSpawn = (command: string, args: readonly string[], options: SpawnOptions) =>
  request(command, args, options, () => child.spawnSync(command, args, options));
export function githubNativeDownload(url: URL) {
  countGithubCall('gh', ['download']);
  return fetch(url, { signal: AbortSignal.timeout(30000) });
}
