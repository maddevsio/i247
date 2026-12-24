import './mocks.js';
import { expect, it, vi } from 'vitest';
import { adeCapacity } from '../../../src/capacity/ade-snapshot.js';
import { failedQuota, observedQuota, quotaWindow } from '../../../src/capacity/quota.js';
import { check, fixture, github } from './fixture.js';

it('reports distinct T3 instance quota, source, and observation age in both binding formats', async () => {
  const config = fixture('work-instance');
  config.profiles.backup = { provider: 'backup-instance', model: 'model' };
  config.profiles.unavailable = { provider: 'unavailable-instance', model: 'model' };
  config.roles.implementer.candidates = ['backup', 'unavailable'];
  github(config);
  const observedAt = '2026-11-10T12:00:00.000Z';
  const product = (account: string, used: number) => ({
    product: 'codex' as const, scope: { host: 'fixture-environment', account },
    quota: { ...observedQuota('t3.provider_snapshot', [{ windows: [quotaWindow(300, used, null)] }], null),
      observed_at: observedAt, age_seconds: 12 },
  });
  vi.mocked(adeCapacity).mockResolvedValue({
    source: 'ade', ade: 't3', status: 'available', reason: null, observed_at: observedAt, freshness: 'fresh',
    cached: false, products: [product('work-instance', 100), product('backup-instance', 15), {
      product: 'codex', scope: { host: 'fixture-environment', account: 'unavailable-instance' }, quota: failedQuota('timeout'),
    }],
  });
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('bindings', expect.arrayContaining([
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.profile', remainingPercent: 0, reason: 'quota_exhausted' }),
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.candidates[0]', remainingPercent: 85,
      source: 't3.provider_snapshot', observedAt, ageSeconds: 12 }),
    expect.objectContaining({ kind: 'quota', path: 'roles.implementer.candidates[1]', status: 'unknown', detail: 'timeout' }),
  ]));
  expect(await check(config, 'text')).toContain('Quota: 85% remaining. t3.provider_snapshot · 2026-11-10T12:00:00.000Z · 12s old');
});
