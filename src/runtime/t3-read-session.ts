import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { cliCommand, nodeEnvironment } from './cli-command.js';
import { t3Refusal } from './t3-read-transport.js';

const run = promisify(execFile);
const sessionSchema = z.object({ sessionId: z.string().min(1), token: z.string().regex(/^[!-~]+$/) });

async function sessionCommand(home: string, args: string[]) {
  const [file, ...prefix] = cliCommand([process.env.T3CODE_CLI_PATH || 't3']);
  return run(file, [...prefix, 'auth', 'session', ...args, '--base-dir', home], {
    env: nodeEnvironment(), encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 65536, windowsHide: true,
  });
}

async function issue(home: string) {
  try {
    const { stdout } = await sessionCommand(home, ['issue', '--scope', 'orchestration:read', '--ttl', '2m', '--label', 'i247 read', '--json']);
    return sessionSchema.parse(JSON.parse(stdout));
  } catch {
    throw t3Refusal('AUTH_FAILED', 'native t3 could not issue a read session');
  }
}

export async function withT3ReadSession<T>(home: string, read: (token: string) => Promise<T>): Promise<T> {
  const session = await issue(home);
  try {
    return await read(session.token);
  } finally {
    // The short TTL also bounds the session when the native revoke is unavailable.
    await sessionCommand(home, ['revoke', session.sessionId]).catch(() => undefined);
  }
}
