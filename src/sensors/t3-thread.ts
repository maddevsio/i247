import { t3Command } from '../schedules/t3-command.js';
import { execFileSync } from 'node:child_process';

/** Shared bounded, read-only CLI boundary; each sensor validates its own evidence. */
export function readT3Thread(cli: string | string[], thread: string): unknown {
  const command = t3Command(typeof cli === 'string' ? [cli] : cli);
  return JSON.parse(execFileSync(command[0], [...command.slice(1), 'thread', 'show', thread, '--json', '--messages', '100'], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}
