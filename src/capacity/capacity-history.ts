import { isReadOnlyCapacity } from './capacity-observation-mode.js';
import { millisecondsPerSecond } from '../model/time-units.js';
import { storagePath } from '../platform/storage-path.js';
import { defaultPolicy } from '../config/policy.js';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { capacityResultSchema } from './capacity-schema.js';
import { readQuotaJson } from './capacity-io.js';
import { failedQuota, quotaReason, QuotaFailure, type ProductQuota } from './capacity-quota.js';

const recordSchema = z.object({ binding: z.string(), entry: capacityResultSchema.shape.products.element });
const transient = new Set(['rate_limit_backoff', 'provider_rate_limited', 'provider_error', 'network_error', 'timeout', 'invalid_response', 'rpc_error']);

/** Persist successes only, fenced by a nonreversible provider/credential binding. */
export async function quotaHistory(product: ProductQuota['product'], identity: string, collect: () => Promise<ProductQuota['quota']>, currentIdentity?: () => string | Promise<string>, historyMs = defaultPolicy.capacityHistoryMs): Promise<ProductQuota['quota']> {
  const binding = createHash('sha256').update(product + '\0' + identity).digest('hex');
  const configured = process.env.XDG_CACHE_HOME;
  const directory = join(storagePath(configured && isAbsolute(configured) ? configured : join(homedir(), '.cache')), 'capacity');
  const path = join(directory, `${product}.json`);
  const temporary = join(directory, `${product}-${randomUUID()}.tmp`);
  try {
    let reading: { quota: ProductQuota['quota'] } | { error: unknown };
    try { reading = { quota: await collect() }; }
    catch (error) { reading = { error }; }
    if (currentIdentity) {
      let current: string;
      try { current = await currentIdentity(); }
      catch { throw new QuotaFailure('credential_changed'); }
      if (current !== identity) throw new QuotaFailure('credential_changed');
    }
    if ('error' in reading) throw reading.error;
    const quota = reading.quota;
    if (quota.status !== 'available' || quota.observed_at === null) throw new QuotaFailure(quota.reason ?? 'invalid_response');
    if (!isReadOnlyCapacity()) saveHistory(directory, temporary, path, binding, product, quota);
    return quota;
  } catch (error) {
    return recoverHistory(error, path, binding, product, historyMs);
  }
}

function saveHistory(directory: string, temporary: string, path: string, binding: string, product: ProductQuota['product'], quota: ProductQuota['quota']) {
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      for (const folder of [dirname(directory), directory]) {
        const info = fs.lstatSync(folder);
        if (!info.isDirectory() || (info.mode & (fs.constants.S_IRWXG | fs.constants.S_IRWXO)) !== 0) throw new Error('Nonprivate cache');
      }
      const entry = capacityResultSchema.shape.products.element.parse({ product, quota });
      fs.writeFileSync(temporary, JSON.stringify({ binding, entry }), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, path);
    } catch { /* Persistence is optional; a successful live observation remains usable. */ }
    finally { try { fs.rmSync(temporary, { force: true }); } catch { /* Optional cleanup may fail alongside storage. */ } }
}

function expireWindows(quota: ProductQuota['quota']) {
          for (const pool of quota.pools) for (const window of pool.windows) {
            if (window.resets_at !== null && Date.parse(window.resets_at) <= Date.now()) Object.assign(window, { state: 'expired_window', used_percent: null, remaining_percent: null });
          }
}

function recoverHistory(error: unknown, path: string, binding: string, product: ProductQuota['product'], historyMs: number): ProductQuota['quota'] {
    const reason = quotaReason(error);
    if (transient.has(reason)) {
      try {
        const saved = recordSchema.parse(readQuotaJson(path));
        const quota = saved.entry.quota;
        const age = quota.observed_at === null ? -1 : Date.now() - Date.parse(quota.observed_at);
        if (saved.binding === binding && saved.entry.product === product && quota.status === 'available' && age >= 0 && age <= historyMs) {
          expireWindows(quota);
          return { ...quota, status: 'unknown', reason, freshness: 'last_known', age_seconds: Math.floor(age / millisecondsPerSecond) };
        }
      } catch { /* Missing, corrupt or foreign history is never quota evidence. */ }
    }
    return failedQuota(reason);
}
