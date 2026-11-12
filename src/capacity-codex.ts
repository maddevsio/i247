import { defaultPolicy } from './policy.js';
import { quotaHistory } from './capacity-history.js';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { failedQuota, quotaReason, observedQuota, quotaWindow, QuotaFailure, type ProductQuota } from './capacity-quota.js';

const windowSchema = z.object({ usedPercent: z.number().int().min(0).max(1000), windowDurationMins: z.number().int().positive().max(5259600).nullish(), resetsAt: z.number().int().positive().max(253402300799).nullish() });
const poolSchema = z.object({
  primary: windowSchema.nullish(), secondary: windowSchema.nullish(),
  credits: z.object({ hasCredits: z.boolean().nullish(), unlimited: z.boolean().nullish() }).nullish(),
});
const limitsSchema = z.object({ rateLimits: poolSchema, rateLimitsByLimitId: z.record(z.string(), poolSchema).nullish(), ordinaryUsageAllowed: z.boolean().nullish() });

function codexLimits(): Promise<{ identity: string; limits?: unknown; failure?: QuotaFailure }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.MAKEFLAGS; delete env.MFLAGS; delete env.MAKELEVEL;
    const child = spawn('codex', ['app-server', '--listen', 'stdio://'], { cwd: tmpdir(), env, stdio: ['pipe', 'pipe', 'ignore'] });
    let buffer = '';
    let bytes = 0;
    let stage = 0;
    let identity = '';
    let limits: unknown;
    let failure: QuotaFailure | null = null;
    let confirmed = false;
    let done = false;
    const finish = (error: QuotaFailure | null, value?: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      if (error && !confirmed) reject(error);
      else resolve(error ? { identity, failure: error } : { identity, limits: value });
    };
    const timer = setTimeout(() => finish(new QuotaFailure('timeout')), 10000);
    const send = (value: unknown) => child.stdin.write(JSON.stringify(value) + '\n');
    child.on('error', (error: NodeJS.ErrnoException) => finish(new QuotaFailure(error.code === 'ENOENT' ? 'cli_not_found' : 'exec_failed')));
    child.stdin.on('error', () => finish(new QuotaFailure('protocol_error')));
    child.on('exit', () => finish(new QuotaFailure('protocol_error')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 65536) { finish(new QuotaFailure('output_limit')); return; }
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        try {
          const message = z.object({ id: z.union([z.number().int(), z.string().max(128)]).optional(), method: z.string().optional(), error: z.unknown().optional(), result: z.unknown().optional() }).parse(JSON.parse(line));
          if (message.method) {
            if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: 'method not found' } });
            continue;
          }
          if (message.id !== stage) continue;
          if (message.error !== undefined) {
            if (stage !== 2) throw new QuotaFailure('rpc_error');
            failure = new QuotaFailure('rpc_error');
          }
          if (stage === 0) {
            z.object({}).parse(message.result);
            stage = 1;
            send({ method: 'initialized', params: {} });
            send({ method: 'account/read', id: 1, params: { refreshToken: false } });
          } else if (stage === 1) {
            const account = z.object({ account: z.object({ type: z.string() }).nullable() }).parse(message.result).account;
            if (account === null) throw new QuotaFailure('not_logged_in');
            if (account.type === 'apiKey') throw new QuotaFailure('api_key_auth_no_subscription_quota');
            identity = JSON.stringify(message.result);
            stage = 2;
            send({ method: 'account/rateLimits/read', id: 2, params: { excludeResetCreditDetails: true } });
          } else if (stage === 2) {
            limits = message.result;
            stage = 3;
            send({ method: 'account/read', id: 3, params: { refreshToken: false } });
          } else {
            if (JSON.stringify(message.result) !== identity) throw new QuotaFailure('credential_changed');
            confirmed = true;
            finish(failure, limits); return;
          }
        } catch (error) {
          finish(error instanceof QuotaFailure ? error : new QuotaFailure('protocol_error')); return;
        }
      }
    });
    send({ method: 'initialize', id: 0, params: { clientInfo: { name: 'project_24_7_capacity', version: '1' } } });
  });
}

export async function collectCodex(historyMs = defaultPolicy.capacityHistoryMs): Promise<ProductQuota> {
  try {
    const reading = await codexLimits();
    const quota = await quotaHistory('codex', reading.identity, async () => {
      if (reading.failure) throw reading.failure;
      const limits = limitsSchema.parse(reading.limits);
      const raw = Object.values(limits.rateLimitsByLimitId ?? {});
      if (!raw.some(pool => JSON.stringify(pool) === JSON.stringify(limits.rateLimits))) raw.push(limits.rateLimits);
      if (raw.length > 32) throw new QuotaFailure('schema_mismatch');
      const pools = raw.map(pool => ({
        windows: [pool.primary, pool.secondary].filter(window => window != null).map(window => quotaWindow(window.windowDurationMins ?? null, window.usedPercent,
          window.resetsAt == null ? null : new Date(window.resetsAt * 1000).toISOString())),
        credits: pool.credits == null ? null : { has_credits: pool.credits.hasCredits ?? null, unlimited: pool.credits.unlimited ?? null },
      }));
      if (!pools.some(pool => pool.windows.length > 0)) throw new QuotaFailure('schema_mismatch');
      return observedQuota('codex.app_server.account_rate_limits_read', pools, limits.ordinaryUsageAllowed ?? null);
    }, undefined, historyMs);
    return { product: 'codex', quota };
  } catch (error) {
    return { product: 'codex', quota: failedQuota(quotaReason(error)) };
  }
}
