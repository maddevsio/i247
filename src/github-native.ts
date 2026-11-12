import { execFileSync, spawnSync, type ExecFileSyncOptionsWithStringEncoding, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';

/** Sole process boundary, also usable by Node's pre-install TypeScript entry point. */
export function githubNativeExec(command: string, args: readonly string[], options: ExecFileSyncOptionsWithStringEncoding) {
  return execFileSync(command, args, options);
}
export function githubNativeSpawn(command: string, args: readonly string[], options: SpawnSyncOptionsWithStringEncoding) {
  return spawnSync(command, args, options);
}
export function githubNativeDownload(url: URL) {
  return fetch(url, { signal: AbortSignal.timeout(30000) });
}
