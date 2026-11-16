import { z } from 'zod';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { capacityResultSchema } from '../../src/capacity/capacity-schema.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';

export function digestFixture(): DigestMessage {
  const data = capacityResultSchema.parse({ source: 'builtin', status: 'available', reason: null, observed_at: null,
    freshness: 'fresh', cached: false, products: [
      { product: 'codex', quota: { status: 'available', reason: null, source: null, observed_at: null, ordinary_usage_allowed: true, freshness: 'live', age_seconds: 0,
        pools: [{ windows: [{ window_minutes: 300, used_percent: 55, remaining_percent: 45, resets_at: '2026-11-20T15:45:00Z', state: 'open' }] }] } },
    ], github: { remaining: 4000, limit: 5000, status: 'available', resets_at: '2026-11-20T15:45:00Z' },
    githubGraphql: { remaining: 10, limit: 5000, status: 'low', resets_at: '2026-11-20T15:45:00Z' },
  });
  const digest = { version: 1, kind: 'sense', project: 'i247<&>', observedAt: '2026-11-20T15:00:00Z', sensors: [
    { id: 'capacity', status: 'observed', data, audience: [], schema: z.toJSONSchema(builtinSensors.capacity.schema), actNow: false, thresholds: [] },
  ] };
  return { role: 'owner', threadId: 'owner', message: `[scheduler] ${digest.project} · quotas\n${compactDigest(digest)}`, digest };
}
