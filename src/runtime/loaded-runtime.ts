import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullSourceSha } from './package-provenance.js';

export function releaseSha(release: string): string | undefined {
  return readSha(join(release, '.verified-runtime.json')) ?? readSha(join(release, 'dist/release.json'));
}

function readSha(path: string): string | undefined {
  try {
    const { sha } = JSON.parse(readFileSync(path, 'utf8')) as { sha?: unknown };
    if (typeof sha === 'string' && fullSourceSha.test(sha)) return sha;
  } catch { /* Identity requires a readable build or release receipt. */ }
}

/** Use the module location, which stays fixed when the launcher symlink changes. */
export function loadedRuntime(release = fileURLToPath(new URL('../..', import.meta.url))) {
  const installedSha = releaseSha(release);
  const sha = installedSha ?? readSha(join(release, 'dist/.build-stamp.json'));
  if (!sha) return;
  const root = dirname(resolve(release));
  return { sha, root, activeAtStartup: installedSha !== undefined && activeRelease(root) === resolve(release) };
}

export function activeRuntimeSha(root: string) {
  const release = activeRelease(root);
  return release && releaseSha(release);
}

function activeRelease(root: string) {
  try { return realpathSync(join(root, 'current')); }
  catch { return undefined; }
}
