import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';
import { execFileSync } from 'node:child_process';

/** Shared bounded, read-only CLI boundary; each sensor validates its own evidence. */
export function readT3Thread(cli: string | string[], thread: string): unknown {
  const command = cliCommand(typeof cli === 'string' ? [cli] : cli);
  return JSON.parse(execFileSync(command[0], [...command.slice(1), 'thread', 'show', thread, '--json', '--messages', '100'], {
    env: nodeEnvironment(), encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}
