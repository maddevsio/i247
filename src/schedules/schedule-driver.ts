import type { WorkerCount } from '../notifications/worker-digest.js';
import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';
import { execFileSync } from 'node:child_process';
import type { sense } from '../sensors/sense.js';

export interface DigestMessage { role: string; threadId: string; message: string; capacityDetail?: boolean; activeWorkers?: WorkerCount; digest?: Awaited<ReturnType<typeof sense>> }
export interface SendDriver {
  format?(message: DigestMessage): string;
  send(message: DigestMessage): void | Promise<void | 'unchanged' | { message: string }>;
}

/** Legacy CLI delivery for configuration notices. */
export function t3CliDriver(command: string[]) {
  return { send: ({ threadId, message }: DigestMessage) => {
    const resolved = cliCommand(command);
    execFileSync(resolved[0], [...resolved.slice(1), 'thread', 'send', threadId, message], {
      env: nodeEnvironment(), encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } };
}
