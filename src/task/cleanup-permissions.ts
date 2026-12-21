import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, rmdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { VerbRefusal } from '../model/verb-refusal.js';
import { checkoutFingerprint } from './checkout.js';

const ownerWrite = 0o200;
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
type Directory = { fd: number; anchor: string; path: string };

function unavailable(): never {
  throw new VerbRefusal('Bound worktree directory was replaced or is unavailable; cleanup refused');
}

function verifyLocation({ anchor, path }: Directory) {
  // If the platform cannot resolve held directory descriptors, refuse recovery.
  let location: string;
  try { location = readlinkSync(anchor); }
  catch { return unavailable(); }
  if (location !== path) unavailable();
}

function withDirectory(entry: string, path: string, action: (directory: Directory) => void) {
  let fd: number;
  try { fd = openSync(entry, directoryFlags); }
  catch { return unavailable(); }
  try {
    const directory = { fd, anchor: `/proc/self/fd/${fd}`, path };
    verifyLocation(directory);
    action(directory);
  } finally {
    closeSync(fd);
  }
}

/** Recovery keeps each lookup and mutation relative to the held parent directory. */
export function removeBoundRemainder(path: string, token: string) {
  const parent = dirname(path);
  withDirectory(parent, parent, directory => removeDirectory(directory, basename(path), token));
}

function removeDirectory(parent: Directory, name: string, token: string) {
  const entry = join(parent.anchor, name);
  withDirectory(entry, join(parent.path, name), directory => {
    const info = fstatSync(directory.fd, { bigint: true });
    if (checkoutFingerprint(info) !== token) unavailable();
    verifyLocation(directory);
    const mode = Number(info.mode);
    if (!(mode & ownerWrite)) fchmodSync(directory.fd, mode | ownerWrite);
    for (const child of readdirSync(directory.anchor)) removeEntry(directory, child);
    verifyLocation(directory);
    if (checkoutFingerprint(lstatSync(entry, { bigint: true })) !== token) unavailable();
    rmdirSync(entry);
    if (fstatSync(directory.fd).nlink !== 0) unavailable();
    verifyLocation(parent);
  });
}

function removeEntry(directory: Directory, name: string) {
  verifyLocation(directory);
  const entry = join(directory.anchor, name);
  const info = lstatSync(entry, { bigint: true });
  if (info.isDirectory()) removeDirectory(directory, name, checkoutFingerprint(info));
  else unlinkSync(entry);
}
