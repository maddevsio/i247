import { execFileSync } from 'node:child_process';

/** Shared bounded, read-only CLI boundary; each sensor validates its own evidence. */
export function readT3Thread(cli: string, thread: string): unknown {
  return JSON.parse(execFileSync(cli, ['thread', 'show', thread, '--json', '--messages', '100'], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}
