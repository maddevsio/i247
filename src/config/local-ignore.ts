import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { VerbRefusal } from '../model/verb-refusal.js';

export const runtimeStateDirectory = '.state';

export function localPath(root: string, path: string) {
  const local = relative(root, path);
  return local === '..' || local.startsWith(`..${sep}`) ? undefined : local;
}

export function inspectIgnore(root: string, path: string, directory: boolean) {
  const tracked = spawnSync('git', ['--literal-pathspecs', '-C', root, 'ls-files', '-z', '--', path], { encoding: 'utf8', timeout: 30_000 });
  const ignored = spawnSync('git', ['-C', root, 'check-ignore', '--no-index', '--quiet', '--', directory ? `${path}/` : path], { timeout: 30_000 });
  const pattern = `/${path.replace(/[\\*?[\] ]/g, '\\$&')}`;
  if (tracked.status !== 0) return { root, path, pattern, status: 'unavailable' };
  if (tracked.stdout) return { root, path, pattern, status: 'tracked', tracked: tracked.stdout.split('\0').slice(0, -1) };
  if (ignored.status === 0) return { root, path, pattern, status: 'ignored' };
  return { root, path, pattern, status: ignored.status === 1 ? 'missing' : 'unavailable' };
}


export function runtimeStatePath(root: string) {
  return resolve(root, runtimeStateDirectory);
}

export function queueStatePath(root: string, settings: { stateDirectory: string }) {
  return resolve(root, settings.stateDirectory);
}

function inGitCheckout(directory: string): boolean {
  if (existsSync(join(directory, '.git'))) return true;
  const parent = dirname(directory);
  return parent !== directory && inGitCheckout(parent);
}

export function requireIgnoredStateDirectory(root: string, directory: string) {
  const path = localPath(root, directory);
  // Standalone stores can also run outside a Git checkout.
  if (path === undefined || !inGitCheckout(resolve(root))) return;
  const { status, pattern } = inspectIgnore(root, path, true);
  if (status !== 'ignored') throw new VerbRefusal(`Local state directory must be ignored: ${directory} (${status}); run i247 hello to inspect Git coverage for ${pattern}`);
}
