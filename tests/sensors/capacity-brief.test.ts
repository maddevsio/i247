import { expect, it } from 'vitest';
import { capacityBrief } from '../../src/sensors/capacity-brief.js';

it('keeps missing quota values unknown and includes provider and throttle states without timestamps', () => {
  expect(capacityBrief({
    products: [
      { product: 'codex', quota: { status: 'unknown', pools: [] } },
      { product: 'claude', quota: { status: 'available', pools: [{ windows: [
        { window_minutes: null, remaining_percent: null, state: 'expired_window' },
        { window_minutes: 300, remaining_percent: 65, state: 'open' },
      ] }] } },
    ], githubGraphql: { remaining: 4500, limit: 5000 }, throttling: { example: undefined },
  } as never)).toBe('codex unknown · claude available window unknown expired_window / 300m 65% left open · GitHub REST unknown · GitHub GraphQL 4500/5000 · throttle unknown');
});
