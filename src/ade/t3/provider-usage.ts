import { percentScale } from '../../model/percent.js';
import { quotaResetExpiryLimit } from '../../capacity/schema.js';
import { z } from 'zod';
import { t3OrchestrationRequest } from './orchestration-rpc.js';
import { withT3Session } from './read-session.js';
import { discoverT3Reader, t3Refusal } from './read-transport.js';
import { boundedThread } from './thread-projection.js';

const id = z.string().min(1);
const usageWindow = z.object({
  id,
  label: id,
  kind: z.enum(['session', 'weekly', 'monthly', 'other']),
  modelIds: z.array(id).optional(),
  providerIds: z.array(id).optional(),
  usedPercent: z.number().min(0).max(percentScale),
  resetsAt: z.iso.datetime().optional(),
  windowDurationMins: z.int().nonnegative().optional(),
});

const provider = z.object({
  instanceId: id,
  driver: id,
  enabled: z.boolean(),
  installed: z.boolean(),
  availability: z.enum(['available', 'unavailable']).optional(),
  auth: z.object({ status: z.enum(['authenticated', 'unauthenticated', 'unknown']) }).optional(),
  models: z.array(z.object({ slug: id })).optional().catch(undefined),
  catalogDigest: id.optional(),
  usageLimits: z.object({
    checkedAt: z.iso.datetime().nullish().catch(undefined),
    windows: z.array(z.unknown()).transform(rows => rows.flatMap(row => {
      const parsed = usageWindow.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    })),
    // T3 ServerProviderUsageLimits carries reset credits separately from windows.
    resetCredits: z.object({
      availableCount: z.int().nonnegative(),
      nextExpiresAt: z.iso.datetime().optional().catch(undefined),
      options: z.array(z.object({
        availableCount: z.int().nonnegative(),
        expiresAt: z.iso.datetime().optional(),
      })).max(quotaResetExpiryLimit).optional().catch(undefined),
    }).nullish().catch(undefined),
    needsUsageAccess: z.literal(true).optional(),
    unavailable: z.object({ reason: z.enum(['unsupported', 'probeFailed']) }).optional(),
  }).optional().catch(undefined),
});

const config = z.object({ providers: z.array(z.unknown()) });
const caller = z.object({ projection: z.object({ thread: z.object({
  id, archivedAt: z.iso.datetime().nullish(), deletedAt: z.iso.datetime().nullish(),
}) }) });

export async function readT3ProviderUsage(threadId: string | undefined, environmentId: string | undefined,
  refresh?: { instanceId?: string }, onAuthenticated?: () => void) {
  const { home, origin, descriptor } = await discoverT3Reader();
  if (environmentId && environmentId !== descriptor.environmentId) {
    throw t3Refusal('UNAVAILABLE', 'provider usage environment does not match the configured T3 environment');
  }
  return withT3Session(home, async token => {
    if (threadId) await verifyThread(origin, token, threadId);
    onAuthenticated?.();
    if (refresh) await t3OrchestrationRequest(origin, token, {
      tag: 'server.refreshProviders', payload: { ...refresh, limitsOnly: true, fresh: true },
    });
    const snapshot = config.parse(await t3OrchestrationRequest(origin, token, { tag: 'server.getConfig', payload: {} }));
    const providers = snapshot.providers.flatMap(row => {
      const parsed = provider.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    });
    return { environmentId: descriptor.environmentId, providers };
  }, refresh ? ['read', 'operate'] : 'read');
}

async function verifyThread(origin: URL, token: string, threadId: string) {
  const thread = caller.parse(await boundedThread(origin, token, threadId)).projection.thread;
  if (thread.id !== threadId || thread.archivedAt || thread.deletedAt) {
    throw t3Refusal('THREAD_NOT_FOUND', 'provider usage caller is unavailable on this T3 environment');
  }
}
