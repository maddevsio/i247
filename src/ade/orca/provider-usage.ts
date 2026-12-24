import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { percentScale } from '../../model/percent.js';
import { z } from 'zod';
import { orcaExecutable } from './executable.js';

const timeout = 30_000;
const outputLimit = 1_048_576;
const latestDate = 8_640_000_000_000_000;
const timestamp = z.int().nonnegative().max(latestDate);
const rateWindow = z.object({
  usedPercent: z.number().min(0).max(percentScale),
  windowMinutes: z.int().nonnegative(),
  resetsAt: timestamp.nullable(),
});
const reading = z.object({
  status: z.enum(['idle', 'fetching', 'ok', 'error', 'unavailable']),
  updatedAt: timestamp,
  session: rateWindow.nullish(),
  weekly: rateWindow.nullish(),
  monthly: rateWindow.nullish(),
  fableWeekly: rateWindow.nullish(),
  buckets: z.array(rateWindow.extend({
    id: z.string().optional(), name: z.string(), group: z.string().optional(), windowName: z.string().optional(),
  })).optional(),
  usageMetadata: z.object({
    readingAccount: z.object({
      accountId: z.string().nullable(), runtime: z.enum(['host', 'wsl']), wslDistro: z.string().nullable(),
    }).optional(),
    account: z.object({ id: z.string().nullable() }).optional(),
    unverifiableOwner: z.boolean().optional(),
    apiKeyBilling: z.boolean().optional(),
    failureKind: z.string().optional(),
    credentialSource: z.string().optional(),
    authProvenance: z.string().optional(),
  }).optional(),
});
const providers = z.object({
  cursor: reading.nullish(),
  antigravity: reading.nullish(),
  claude: reading.nullish(),
  codex: reading.nullish(),
  kimi: reading.nullish(),
  opencodeGo: reading.nullish(),
});
const antigravityLaunch = z.object({
  activeAccountId: z.string().nullable(),
  selectedAccountId: z.string().nullable(),
  chatUsesAgy: z.boolean().optional(),
  chatAgySignedOut: z.boolean().optional(),
  chatGoogleSignInInUse: z.enum(['agy', 'orca']).optional(),
  agyAdcAuth: z.literal(true).optional(),
  resolvedWslDistro: z.string().optional(),
});
const response = z.object({
  ok: z.literal(true),
  result: z.object({ rateLimits: providers, antigravity: antigravityLaunch.optional() }),
});

/** The account CLI refreshes stale usage within Orca's own throttles. */
export async function readOrcaProviderUsage() {
  const command = orcaExecutable(process.env);
  if (!command) throw new Error('Orca account CLI unavailable');
  const { stdout } = await promisify(execFile)(command, ['account', 'list', '--json'], {
    timeout, maxBuffer: outputLimit, encoding: 'utf8', killSignal: 'SIGKILL',
  });
  return response.parse(JSON.parse(stdout)).result;
}
