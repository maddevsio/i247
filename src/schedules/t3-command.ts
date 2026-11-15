import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

function executable(path: string) {
  try { accessSync(path, constants.X_OK); return true; }
  catch { return false; }
}

/** Resolve the standard T3 installation without changing explicit host commands. */
export function t3Command(command: string[]) {
  if (command[0] !== 't3') return command;
  const candidates = (process.env.PATH ?? '').split(delimiter).map(directory => join(directory, 't3'));
  candidates.push(join(homedir(), '.t3', 'bin', 't3'));
  return [candidates.find(executable) ?? 't3', ...command.slice(1)];
}
