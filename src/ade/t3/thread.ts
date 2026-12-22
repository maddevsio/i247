import { cliCommand, nodeEnvironment } from '../../runtime/cli-command.js';
import { execFileSync } from 'node:child_process';

const messageReadLimit = 100;

/** Shared bounded, read-only CLI boundary. Callers validate their own evidence. */
export function readT3Thread(cli: string | string[], thread: string, messages = messageReadLimit): unknown {
  const command = cliCommand(typeof cli === 'string' ? [cli] : cli);
  return JSON.parse(execFileSync(command[0], [...command.slice(1), 'thread', 'show', thread, '--json', '--messages', String(messages)], {
    env: nodeEnvironment(), encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}
