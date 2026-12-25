import { expect, it } from 'vitest';
import { capacityBrief } from '../../src/sensors/capacity-brief.js';

it('keeps missing quota values unknown and includes provider and throttle states without timestamps', () => {
  expect(capacityBrief({
    products: [
      { product: 'codex', quota: { status: 'unknown', pools: [] } },
      { product: 'claude', quota: { status: 'available', pools: [{ windows: [
        { window_minutes: null, remaining_percent: null, state: 'expired_window' },
        { window_minutes: 300, remaining_percent: 65, state: 'open', resets_at: '2026-11-16T00:00:00Z' },
        { window_minutes: 90, remaining_percent: 50, state: 'open', resets_at: null },
      ] }] } },
    ], githubGraphql: { remaining: 4500, limit: 5000 }, throttling: { example: undefined },
  } as never)).toBe('codex unknown · claude available window unknown expired_window reset unknown / 5h 65% left open reset 2026-11-16T00:00Z / 90m 50% left open reset unknown · GitHub REST unknown · GitHub GraphQL 4500/5000 · throttle unknown');
});

it('shows a scoped provider action and named fractional window in the brief', () => {
  const output = capacityBrief({
    source: 'ade',
    ade: 'orca',
    reason: 'stale',
    products: [{ product: 'opencode', quota: { status: 'available', reason: null, pools: [{ windows: [{
      label: 'Monthly', window_minutes: null, remaining_percent: 0.25, state: 'open', resets_at: null,
    }] }] } }, { product: 'kimi', quota: { status: 'unknown', reason: 'provider_error', pools: [] } }],
    capacityRestrictions: [
      { provider: 'opencode', roles: ['implementer'], windowMinutes: 300, reset: null, action: 'notify' },
      { windowMinutes: 10080, reset: null, action: 'notify' },
    ],
  } as never);
  expect(output).toContain('opencode ordinary quota restricted Monthly window 0.25% left');
  expect(output).toContain('policy action: notify for implementer');
  expect(output.split(' · ')).toEqual(expect.arrayContaining([
    'kimi unknown (provider_error)',
    'quota observation: stale',
    'OpenCode 7d blocking window, reset unknown, policy action: notify (wait for reset or use a verified eligible alternative)',
  ]));
});
