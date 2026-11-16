import { accessSync, constants, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';

/** Install in an existing writable PATH directory, or an explicit test/operator override. */
export function installCli(root: string, directory: string, path = process.env.PATH ?? '') {
  const selected = directory || path.split(delimiter).filter(Boolean).find(candidate => {
    try { accessSync(candidate, constants.W_OK); return true; }
    catch { return false; }
  });
  if (!selected) throw new Error('No writable directory on PATH; set BINDIR to a writable PATH directory');
  mkdirSync(selected, { recursive: true });
  const launcher = join(selected, 'i247');
  rmSync(launcher, { force: true });
  symlinkSync(resolve(root, 'bin/i247.mjs'), launcher);
  return launcher;
}
