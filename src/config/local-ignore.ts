import { spawnSync } from 'node:child_process';
import { relative, sep } from 'node:path';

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
