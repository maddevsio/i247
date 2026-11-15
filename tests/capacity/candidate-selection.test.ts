import { afterEach, expect, it, vi } from 'vitest';
import { selectCandidate } from '../../src/capacity/candidate-selection.js';
import * as runtime from '../../src/throttle/throttle-runtime.js';
import { throttleNow, throttleReset, throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

const first = { provider: 'codex' as const, model: 'gpt-6.1-sol', effort: 'high' };
const second = { provider: 'opencode' as const, model: 'opencode-go/deepseek-v4.1-flash' };
let scenario: ReturnType<typeof throttleScenario> | undefined;
afterEach(() => { scenario?.close(); scenario = undefined; });

function setup() {
  scenario = throttleScenario();
  const config = scenario.config;
  config.roles.implementer.candidates = [first, second];
  config.projects.example.capacity.throttle!.providers.opencode = config.projects.example.capacity.throttle!.providers.codex;
  const snapshot = throttleSnapshot(9);
  snapshot.products.push({ ...throttleSnapshot(80).products[0], product: 'opencode' });
  scenario.collect.mockResolvedValue(snapshot);
  return { config, snapshot, select: () => selectCandidate(config, 'example', 'implementer', snapshot, Date.now()) };
}

it('selects the first verified candidate, skips low quota, and returns after reset with renewed evidence', async () => {
  const { config, snapshot } = setup();
  await runtime.withThrottle(config, 'example', () => {
    const result = runtime.candidateLaunch(config, 'example', 'implementer');
    expect(result?.candidate).toEqual(second);
    expect(result?.reasons).toEqual([`codex/300 below 20% until ${throttleReset}`]);
    snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 90;
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(second);
  });
  // Cooldown persists across invocations, not just within one launch.
  await runtime.withThrottle(config, 'example', () => {
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(second);
    vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.candidate).toBeNull();
    snapshot.products[0].quota.observed_at = throttleReset;
    snapshot.products[0].quota.pools[0].windows[0].resets_at = '2026-11-13T06:00:00Z';
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(first);
  });
});

it('reports exhausted and unknown candidates without treating reset or missing policy as availability', () => {
  const { config, snapshot, select } = setup();
  snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 20;
  expect(select()?.candidate).toEqual(first);
  snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 9;
  snapshot.products[1].quota.pools[0].windows[0].remaining_percent = 0;
  expect(select()).toMatchObject({ candidate: null, notice: expect.stringContaining('assignment proceeds') });
  snapshot.products[0].quota.pools[0].windows[0].resets_at = null;
  expect(select()?.reasons[0]).toContain('unknown reset');
  snapshot.products[0].quota.freshness = 'last_known';
  snapshot.products[1].quota.pools[0].windows[0].remaining_percent = null;
  expect(select()?.reasons).toEqual(['codex quota unknown; not selected', 'opencode quota unknown; not selected']);
  snapshot.products[1].quota.pools[0].windows.push({ ...snapshot.products[1].quota.pools[0].windows[0], remaining_percent: 80 });
  expect(select()?.candidate).toBeNull();
  expect(selectCandidate(config, 'example', 'implementer', undefined, throttleNow)?.candidate).toBeNull();
  delete config.projects.example.capacity.throttle;
  expect(select()?.candidate).toBeNull();
  expect(runtime.candidateLaunch(config, 'example', 'implementer')?.candidate).toBeNull();
  delete config.roles.implementer.candidates;
  expect(select()).toBeUndefined();
});

it('retains a low observation with unknown reset and leaves unconfigured roles alone', async () => {
  const { config, snapshot } = setup();
  snapshot.products[0].quota.pools[0].windows[0].resets_at = null;
  await runtime.withThrottle(config, 'example', () => {
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.reasons[0]).toContain('unknown reset');
    expect(runtime.candidateLaunch(config, 'example', 'reviewer')).toBeUndefined();
  });
  expect(selectCandidate(config, 'example', 'absent', snapshot, throttleNow)).toBeUndefined();
});
