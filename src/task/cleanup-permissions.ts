import { closeSync, constants, fchmodSync, lstatSync, openSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ownerWrite = 0o200;

/** Git's recursive removal can leave owner-read-only cache directories behind. */
export function makeDirectoriesWritable(path: string) {
  const info = lstatSync(path);
  if (!info.isDirectory()) return;
  if (!(info.mode & ownerWrite)) {
    const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { fchmodSync(fd, info.mode | ownerWrite); }
    finally { closeSync(fd); }
  }
  for (const name of readdirSync(path)) makeDirectoriesWritable(join(path, name));
}
