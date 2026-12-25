import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { percentScale } from '../../model/percent.js';
import { maxFourDigitEpochSeconds, millisecondsPerSecond } from '../../model/time-units.js';
import { quotaResetExpiryLimit } from '../../capacity/schema.js';
import { z } from 'zod';
import { orcaExecutable } from './executable.js';

const timeout = 30_000;
const outputLimit = 1_048_576;
const latestDate = 8_640_000_000_000_000;
const timestamp = z.int().nonnegative().max(latestDate);
const expiryTimestamp = timestamp.max(maxFourDigitEpochSeconds * millisecondsPerSecond + millisecondsPerSecond - 1);
const rateWindow = z.object({
  usedPercent: z.number().min(0).max(percentScale),
  windowMinutes: z.int().nonnegative(),
  resetsAt: timestamp.nullable(),
});
const reading = z.object({
  status: z.enum(['idle', 'fetching', 'ok', 'error', 'unavailable']),
  updatedAt: timestamp.nullish().catch(undefined),
  session: rateWindow.nullish(),
  weekly: rateWindow.nullish(),
  monthly: rateWindow.nullish(),
  fableWeekly: rateWindow.nullish(),
  buckets: z.array(rateWindow.extend({
    id: z.string().optional(), name: z.string(), group: z.string().optional(), windowName: z.string().optional(),
  })).optional(),
  extraUsage: z.object({
    unit: z.literal('credits'),
    enabled: z.boolean(),
    unlimited: z.boolean().optional(),
    balance: z.number().nonnegative().nullish().catch(undefined),
  }).nullish().catch(undefined),
  rateLimitResetCredits: z.object({
    availableCount: z.int().nonnegative(),
    nextExpiresAt: expiryTimestamp.nullish().catch(undefined),
    credits: z.array(z.object({ status: z.string(), expiresAt: expiryTimestamp.nullish() }))
      .max(quotaResetExpiryLimit).optional().catch(undefined),
  }).nullish().catch(undefined),
  usageMetadata: z.object({
    source: z.unknown().optional(),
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
const inactive = z.array(z.object({ accountId: z.string(), rateLimits: reading.nullable() }));
const providers = z.object({
  inactiveCodexAccounts: inactive.optional(),
  inactiveClaudeAccounts: inactive.optional(),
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
const inventory = z.object({
  accounts: z.array(z.object({
    id: z.string(), displayName: z.string().optional(), label: z.string().optional(), signedOutAt: timestamp.optional(),
    needsSignIn: z.literal(true).optional(), mismatchedLogin: z.object({}).optional(), runsOnSystemDefault: z.literal(true).optional(),
    managedHomeRuntime: z.enum(['host', 'wsl']).optional(), managedAuthRuntime: z.enum(['host', 'wsl']).optional(),
  })),
  activeAccountId: z.string().nullable(),
  systemDefault: z.object({ hasAuth: z.boolean() }).optional(),
  systemDefaultNeedsSignIn: z.enum(['missing', 'expired']).optional(),
  activeAccountIdsByRuntime: z.object({ host: z.string().nullable() }).optional(),
});
const response = z.object({
  ok: z.literal(true),
  _meta: z.object({ runtimeId: z.string() }).optional(),
  result: z.object({
    rateLimits: providers, antigravity: antigravityLaunch.optional(),
    codex: inventory.optional(), claude: inventory.optional(), opencode: inventory.optional(),
    inactiveCodexAccounts: inactive.optional(), inactiveClaudeAccounts: inactive.optional(),
  }),
});

/** The account CLI refreshes stale usage within Orca's own throttles. */
export async function readOrcaProviderUsage(runtimeId?: string) {
  const command = orcaExecutable(process.env);
  if (!command) throw new Error('Orca account CLI unavailable');
  const { stdout } = await promisify(execFile)(command, ['account', 'list', '--json'], {
    timeout, maxBuffer: outputLimit, encoding: 'utf8', killSignal: 'SIGKILL',
  });
  const parsed = response.parse(JSON.parse(stdout));
  if (runtimeId && parsed._meta && runtimeId !== parsed._meta.runtimeId) throw new Error('Orca account runtime changed');
  return parsed.result;
}
