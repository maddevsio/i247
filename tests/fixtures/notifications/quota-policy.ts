import type { ThrottleStatus } from '../../../src/config/throttle-schema.js';

export function creditPolicy(): ThrottleStatus {
  return { mode: 'normal', maxImplementers: null, unknown: [], reasons: [{
    key: 'codex/10080/empty', bucket: 'codex/10080', rule: 'empty', strategy: 'stop',
    selectedRemedy: 'credits', skippedRemedies: [], bankedResets: 3, cap: null, remaining: 0, below: 1,
    reset: '2026-11-20T15:45:00Z', observedAt: '2026-11-20T15:00:00Z', freshness: 'fresh',
    visibilityOnly: true, binding: null,
  }] };
}

