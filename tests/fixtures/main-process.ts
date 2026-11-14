import * as childProcess from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';

/** A real CLI subprocess with a private filesystem boundary. */
export function mainProcessFixture(prefix: string) {
  const directory = temporaryDirectory(prefix);
  return {
    ...directory,
    file: (name: string, text: string) => { const path = join(directory.path, name); writeFileSync(path, text); return path; },
    run: (args: string[], options: childProcess.SpawnSyncOptionsWithStringEncoding = { encoding: 'utf8' }) => childProcess.spawnSync(process.execPath, ['dist/main.js', ...args], options),
  };
}
