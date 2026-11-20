import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { providerBackoff } from './capacity-backoff.js';
import { QuotaFailure } from './capacity-quota.js';

type BeforeConsume = (reading: { identity: string; limits: unknown }) => string;
type Reading = { identity: string; limits?: unknown; failure?: QuotaFailure };
type Session = {
  buffer: string; bytes: number; stage: number; identity: string;
  limits: unknown; failure: QuotaFailure | null; confirmed: boolean; done: boolean; beforeConsume?: BeforeConsume;
};
type Send = (value: unknown) => unknown;
type Finish = (error: QuotaFailure | null, value?: unknown) => void;
const messageSchema = z.object({ id: z.union([z.number().int(), z.string().max(128)]).optional(),
  method: z.string().optional(), error: z.unknown().optional(), result: z.unknown().optional() });

const initializationResultSchema = z.object({});
const accountResultSchema = z.object({ account: z.object({ type: z.string() }).nullable() });

export function readCodexLimits(beforeConsume?: BeforeConsume): Promise<Reading> {
  return new Promise((resolve, reject) => startSession(resolve, reject, beforeConsume));
}

function startCodex() {
  const env = { ...process.env };
  delete env.MAKEFLAGS; delete env.MFLAGS; delete env.MAKELEVEL;
  return spawn(cliCommand(['codex'])[0], ['app-server', '--listen', 'stdio://'], { cwd: tmpdir(), env: nodeEnvironment(env), stdio: ['pipe', 'pipe', 'ignore'] });
}

function startSession(resolve: (reading: Reading) => void, reject: (error: unknown) => void, beforeConsume?: BeforeConsume) {
  const child = startCodex();
  const session: Session = { buffer: '', bytes: 0, stage: 0, identity: '', limits: undefined,
    failure: null, confirmed: false, done: false, beforeConsume };
  const finish: Finish = (error, value) => {
    if (session.done) return;
    session.done = true;
    clearTimeout(timer);
    child.kill('SIGKILL');
    if (error && !session.confirmed) reject(error);
    else resolve(error ? { identity: session.identity, failure: error } : { identity: session.identity, limits: value });
  };
  const timer = setTimeout(() => finish(new QuotaFailure('timeout')), 10000);
  const send: Send = value => child.stdin.write(JSON.stringify(value) + '\n');
  child.on('error', (error: NodeJS.ErrnoException) => finish(new QuotaFailure(error.code === 'ENOENT' ? 'cli_not_found' : 'exec_failed')));
  child.stdin.on('error', () => finish(new QuotaFailure('protocol_error')));
  child.on('exit', () => finish(new QuotaFailure('protocol_error')));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => consumeChunk(session, chunk, send, finish));
  send({ method: 'initialize', id: 0, params: { clientInfo: { name: 'project_24_7_capacity', version: '1' } } });
}

function consumeChunk(session: Session, chunk: string, send: Send, finish: Finish) {
  session.bytes += Buffer.byteLength(chunk);
  if (session.bytes > 65536) { finish(new QuotaFailure('output_limit')); return; }
  session.buffer += chunk;
  let newline;
  while ((newline = session.buffer.indexOf('\n')) !== -1) {
    const line = session.buffer.slice(0, newline); session.buffer = session.buffer.slice(newline + 1);
    try {
      const message = messageSchema.parse(JSON.parse(line));
      if (message.method) {
        if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: 'method not found' } });
        continue;
      }
      if (message.id !== session.stage) continue;
      if (message.error !== undefined) {
        if (session.stage !== 2) throw new QuotaFailure('rpc_error');
        providerBackoff('codex', session.identity, 60000);
        session.failure = new QuotaFailure('rpc_error');
      }
      if (advanceResponse(session, message, send, finish)) return;
    } catch (error) {
      finish(error instanceof QuotaFailure ? error : new QuotaFailure('protocol_error')); return;
    }
  }
}

function advanceResponse(session: Session, message: z.infer<typeof messageSchema>, send: Send, finish: Finish): boolean {
  switch (session.stage) {
    case 0: {
      initializationResultSchema.parse(message.result);
      session.stage = 1;
      send({ method: 'initialized', params: {} });
      send({ method: 'account/read', id: 1, params: { refreshToken: false } });
      break;
    }
    case 1: {
      const account = accountResultSchema.parse(message.result).account;
      if (account === null) throw new QuotaFailure('not_logged_in');
      if (account.type === 'apiKey') throw new QuotaFailure('api_key_auth_no_subscription_quota');
      session.identity = JSON.stringify(message.result);
      try { providerBackoff('codex', session.identity); }
      catch (error) { session.confirmed = true; throw error; }
      session.stage = 2;
      send({ method: 'account/rateLimits/read', id: 2, params: { excludeResetCreditDetails: false } });
      break;
    }
    case 2: {
      session.limits = message.result;
      session.stage = 3;
      send({ method: 'account/read', id: 3, params: { refreshToken: false } });
      break;
    }
    case 3: {
      if (JSON.stringify(message.result) !== session.identity) throw new QuotaFailure('credential_changed');
      session.confirmed = true;
      if (session.beforeConsume && !session.failure) {
        const idempotencyKey = session.beforeConsume({ identity: session.identity, limits: session.limits });
        session.stage = 4;
        send({ method: 'account/rateLimitResetCredit/consume', id: 4, params: { idempotencyKey } });
      } else { finish(session.failure, session.limits); return true; }
      break;
    }
    default: {
      finish(null, message.result);
      return true;
    }
  }
  return false;
}
