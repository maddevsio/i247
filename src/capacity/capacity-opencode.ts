import { defaultPolicy } from '../config/policy.js';
import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { quotaHistory } from './capacity-history.js';
import { quotaReset, quotaToken, readQuotaJson, readQuotaUsage } from './capacity-io.js';
import { fullQuotaPercent, failedQuota, quotaReason, observedQuota, quotaWindow, QuotaFailure, type ProductQuota } from './capacity-quota.js';

const quotaWindowMinutes = { rolling: 300, weekly: 10_080, monthly: null };

const authKey = z.object({ type: z.enum(['api', 'key']), key: quotaToken });
const usageWindow = z.object({ status: z.enum(['ok', 'rate-limited']), percent: z.number(), resetsAt: quotaReset });
const usageSchema = z.object({ usage: z.object({ rolling: usageWindow, weekly: usageWindow, monthly: usageWindow }) });

const legacyCredentialsSchema = z.object({ 'opencode-go': authKey });
const storedCredentialValueSchema = z.string();
const storedCredentialSchema = z.object({ type: z.literal('key'), key: quotaToken });

function sqlite(): typeof import('node:sqlite') {
  const emitWarning = process.emitWarning;
  // Load synchronously so the filter cannot span unrelated asynchronous work.
  process.emitWarning = (...args: unknown[]) => {
    if (args[0] === 'SQLite is an experimental feature and might change at any time' && args[1] === 'ExperimentalWarning') return;
    Reflect.apply(emitWarning, process, args);
  };
  try { return process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite'); }
  finally { process.emitWarning = emitWarning; }
}

async function keyFromStore(): Promise<string> {
  const configured = process.env.XDG_DATA_HOME;
  const directory = join(configured && isAbsolute(configured) ? configured : join(homedir(), '.local', 'share'), 'opencode');
  const override = process.env.OPENCODE_DB;
  const path = override && isAbsolute(override) ? override : join(directory, 'opencode.db');
  let info;
  try { info = lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new QuotaFailure('credentials_unavailable');
    return legacyCredentialsSchema.parse(readQuotaJson(join(directory, 'auth.json')))['opencode-go'].key;
  }
  if (!info.isFile()) throw new QuotaFailure('credentials_unavailable');
  const { DatabaseSync } = sqlite();
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    database.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000');
    const rows = database.prepare("SELECT CASE WHEN length(CAST(value AS BLOB)) <= 16384 THEN value END AS value FROM credential WHERE integration_id = ? AND active = 1 LIMIT 2").all('opencode-go');
    if (rows.length === 0) throw new QuotaFailure('credentials_unavailable');
    if (rows.length > 1) throw new QuotaFailure('ambiguous_account');
    const value = storedCredentialValueSchema.parse(rows[0].value);
    return storedCredentialSchema.parse(JSON.parse(value)).key;
  } finally { database.close(); }
}

export async function collectOpenCode(historyMs = defaultPolicy.capacityHistoryMs): Promise<ProductQuota> {
  try {
    const key = await keyFromStore();
    const quota = await quotaHistory('opencode', key, async () => {
      const input = usageSchema.parse(await readQuotaUsage('opencode', key));
      const windows = (['rolling', 'weekly', 'monthly'] as const).map(name => {
        const value = input.usage[name];
        if (value.resetsAt == null) throw new QuotaFailure('invalid_response');
        return quotaWindow(quotaWindowMinutes[name], value.status === 'rate-limited' ? fullQuotaPercent : value.percent, value.resetsAt);
      });
      return observedQuota('opencode.zen_go_usage', [{ windows }], null);
    }, keyFromStore, historyMs);
    return { product: 'opencode', quota };
  } catch (error) {
    return { product: 'opencode', quota: failedQuota(quotaReason(error)) };
  }
}
