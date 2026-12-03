import { digestFixture } from '../digest-fixture.js';
import type { CapacitySnapshot } from '../../../src/capacity/capacity-schema.js';

/** Facts transcribed from the received natural digest; no new observation or send. */
export function telegramScreenshot() {
  const message = digestFixture();
  const report = message.digest!;
  report.project = 'i247';
  report.observedAt = '2026-11-16T22:26:13.514Z';
  const template = report.sensors[0];
  const data = template.data as CapacitySnapshot;
  const codex = data.products[0];
  Object.assign(codex.quota, { ordinary_usage_allowed: false, resets: { available_count: 2, expires_at: [] } });
  codex.quota.pools = [{ windows: [{ window_minutes: 10080, remaining_percent: 0, used_percent: 100,
    resets_at: '2026-11-20T15:45:00Z', state: 'exhausted' }], credits: { has_credits: true, unlimited: false, balance: 23517.44 } }];
  data.products.push(
    { product: 'claude', quota: { ...codex.quota, status: 'unknown', ordinary_usage_allowed: null, pools: [], resets: { available_count: null, expires_at: [] } } },
    { product: 'opencode', quota: { ...codex.quota, ordinary_usage_allowed: true, resets: undefined, pools: [{ windows: [
      { window_minutes: 300, remaining_percent: 93, used_percent: 7, resets_at: '2026-11-17T03:06:00Z', state: 'open' },
      { window_minutes: 10080, remaining_percent: 62, used_percent: 38, resets_at: '2026-11-23T00:00:00Z', state: 'open' },
      { window_minutes: null, remaining_percent: 71, used_percent: 29, resets_at: '2026-12-15T18:41:00Z', state: 'open' },
    ] }] } },
    { product: 'kimi', quota: { ...codex.quota, status: 'unknown', ordinary_usage_allowed: null, resets: undefined, pools: [] } },
  );
  Object.assign(data, { github: null, githubGraphql: null, throttling: { i247: { reasons: [
    { bucket: 'codex/10080', selectedRemedy: 'credits', freshness: 'fresh' },
  ] } } });
  report.sensors = [template,
    { ...template, id: 'host-load', data: { load5: 4.4, cpus: 8, cpuPercent: 61, cpuIntervalMs: 8830, disk: {
      path: '/media/blitz/hdd/development/project-24-7', availableBytes: 811448418304, totalBytes: 983349346304,
      availablePercent: 82.5, observedAt: report.observedAt,
    } } as never },
    { ...template, id: 'board', data: { tasks: 25, actionable: 2, openPrs: 2,
      stages: { implementation: 2, ci: 0, review: 0, delivery: 0, done: 0 }, ready: 2, waiting: 1, backlog: 22 } as never },
  ];
  return message;
}
