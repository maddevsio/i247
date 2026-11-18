import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';
import { execFileSync } from 'node:child_process';
import type { sense } from '../sensors/sense.js';

export interface DigestMessage { role: string; threadId: string; message: string; capacityDetail?: boolean; activeWorkers?: number | null; quotaActors?: string[]; digest?: Awaited<ReturnType<typeof sense>> }
export interface SendDriver {
  format?(message: DigestMessage): string;
  send(message: DigestMessage): void | Promise<void>;
}

/** Queue into an existing thread. This driver never launches an agent or retries. */
export function t3CliDriver(command: string[]): SendDriver {
  return { send: ({ threadId, message }) => {
    const resolved = cliCommand(command);
    execFileSync(resolved[0], [...resolved.slice(1), 'thread', 'send', threadId, message], {
      env: nodeEnvironment(), encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } };
}
