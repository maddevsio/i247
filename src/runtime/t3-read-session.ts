import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { cliCommand, nodeEnvironment } from './cli-command.js';
import { t3Refusal } from './t3-read-transport.js';

const sessionSchema = z.object({ sessionId: z.string().min(1), token: z.string().regex(/^[!-~]+$/) });

async function sessionCommand(home: string, args: string[], signal?: AbortSignal) {
  const [file, ...prefix] = cliCommand([process.env.T3CODE_CLI_PATH || 't3']);
  return promisify(execFile)(file, [...prefix, 'auth', 'session', ...args, '--base-dir', home], {
    env: nodeEnvironment(), encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 65536, windowsHide: true, signal,
  });
}

type SessionScope = 'read' | 'operate';

async function issue(home: string, scope: SessionScope, signal?: AbortSignal) {
  try {
    const { stdout } = await sessionCommand(home, ['issue', '--scope', 'orchestration:' + scope, '--ttl', '2m', '--label', 'i247 ' + scope, '--json'], signal);
    return sessionSchema.parse(JSON.parse(stdout));
  } catch {
    throw t3Refusal('AUTH_FAILED', 'native t3 could not issue an orchestration:' + scope + ' session');
  }
}

export async function withT3Session<T>(home: string, run: (token: string) => Promise<T>, scope: SessionScope = 'read', deadline?: AbortSignal): Promise<T> {
  const session = await issue(home, scope, deadline);
  try {
    return await run(session.token);
  } finally {
    // The short TTL also bounds the session when the native revoke is unavailable.
    await sessionCommand(home, ['revoke', session.sessionId], deadline).catch(() => undefined);
  }
}
