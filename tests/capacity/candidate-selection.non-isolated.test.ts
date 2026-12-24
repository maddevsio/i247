import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import { selectCandidate } from '../../src/capacity/candidate-selection.js';
import * as bindings from '../../src/config/state/bindings.js';
import * as runtime from '../../src/throttle/runtime.js';
import { throttleNow, throttleReset, throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

const first = { provider: 'codex' as const, model: 'gpt-6.1-sol', effort: 'high', options: { serviceTier: 'priority' } };
const second = { provider: 'opencode' as const, model: 'opencode-go/deepseek-v4.1-flash' };
let scenario: ReturnType<typeof throttleScenario> | undefined;
afterEach(() => { scenario?.close(); scenario = undefined; });

function setup() {
  scenario = throttleScenario();
  const config = scenario.config;
  Object.assign(config.profiles, { first, second });
  config.roles.implementer.candidates = ['first', 'second'];
  config.capacity.throttle!.providers.opencode = config.capacity.throttle!.providers.codex;
  const snapshot = throttleSnapshot(9);
  snapshot.products.push({ ...throttleSnapshot(80).products[0], product: 'opencode' });
  scenario.collect.mockResolvedValue(snapshot);
  return { config, snapshot, select: () => selectCandidate(config, 'implementer', snapshot, Date.now()) };
}

function observedCandidate(config: ReturnType<typeof setup>['config']) {
  return runtime.candidateLaunch(config, 'example', 'implementer')?.candidate;
}

it('selects the first verified candidate, skips low quota, and returns after reset with renewed evidence', async () => {
  const { config, snapshot } = setup();
  await runtime.withThrottle(config, 'example', () => {
    const result = runtime.candidateLaunch(config, 'example', 'implementer');
    expect(result?.candidate).toEqual(second);
    expect(result?.reasons).toEqual([`codex/300 below 20% until ${throttleReset}`]);
    snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 90;
    expect(observedCandidate(config)).toEqual(second);
  });
  // Cooldown persists across invocations, not just within one launch.
  await runtime.withThrottle(config, 'example', () => {
    expect(observedCandidate(config)).toEqual(second);
    vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
    expect(observedCandidate(config)).toBeNull();
    snapshot.products[0].quota.observed_at = throttleReset;
    snapshot.products[0].quota.pools[0].windows[0].resets_at = '2026-11-13T06:00:00Z';
    expect(observedCandidate(config)).toEqual(first);
  });
});

it('reports exhausted and unknown candidates without treating reset or missing policy as availability', () => {
  const { config, snapshot, select } = setup();
  snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 20;
  expect(select()?.candidate).toEqual(first);
  snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 9;
  snapshot.products[1].quota.pools[0].windows[0].remaining_percent = 0;
  expect(select()).toMatchObject({ candidate: null, notice: asymmetric.stringContaining('assignment proceeds') });
  snapshot.products[0].quota.pools[0].windows[0].resets_at = null;
  expect(select()?.reasons[0]).toContain('unknown reset');
  snapshot.products[0].quota.freshness = 'last_known';
  snapshot.products[1].quota.pools[0].windows[0].remaining_percent = null;
  expect(select()?.reasons).toEqual(['codex quota unknown; not selected', 'opencode quota unknown; not selected']);
  snapshot.products[1].quota.pools[0].windows.push({ ...snapshot.products[1].quota.pools[0].windows[0], remaining_percent: 80 });
  expect(select()?.candidate).toBeNull();
  expect(selectCandidate(config, 'implementer', undefined, throttleNow)?.candidate).toBeNull();
  delete config.capacity.throttle;
  expect(select()?.candidate).toBeNull();
  expect(observedCandidate(config)).toBeNull();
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
  expect(selectCandidate(config, 'absent', snapshot, throttleNow)).toBeUndefined();
});

it('checks Codex 5h even when only 7d policy is configured and binds to the latest exhausted reset', async () => {
  const { config, snapshot, select } = setup();
  config.capacity.throttle!.providers.codex = { ...config.capacity.throttle!.providers.codex!, windows: [
    { ...config.capacity.throttle!.providers.codex!.windows[0], windowMinutes: 10080 },
  ] };
  const windows = snapshot.products[0].quota.pools[0].windows;
  const later = '2026-11-13T02:00:00Z';
  windows.push({ ...windows[0], window_minutes: 10080, remaining_percent: 80 });
  windows[0].remaining_percent = 0;
  expect(select()?.candidate).toEqual(second);
  expect(select()?.reasons[0]).toContain('codex/300');
  windows[1].remaining_percent = 0;
  windows[1].resets_at = later;
  expect(select()?.reasons[0]).toContain(`codex/10080 below 20% until ${later}`);
  windows[0].resets_at = null;
  expect(select()?.reasons[0]).toContain('unknown reset');
  windows[0].resets_at = throttleReset;
  windows[1].resets_at = null;
  expect(select()?.reasons[0]).toContain('unknown reset');
  windows[1].resets_at = later;
  await runtime.withThrottle(config, 'example', () => {
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.reasons[0]).toContain(later);
    vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
    snapshot.products[0].quota.observed_at = throttleReset;
    windows[0].remaining_percent = 90;
    windows[0].resets_at = '2026-11-13T06:00:00Z';
    expect(observedCandidate(config)).toBeNull();
    vi.mocked(Date.now).mockReturnValue(Date.parse(later));
    expect(observedCandidate(config)).toBeNull();
    snapshot.products[0].quota.observed_at = later;
    windows[1].remaining_percent = 80;
    windows[1].resets_at = '2026-11-20T02:00:00Z';
    expect(observedCandidate(config)).toEqual(first);
  });
});

it('checks OpenCode monthly quota, unknown windows and reset recovery across anonymous pools', async () => {
  const { config, snapshot, select } = setup();
  const quota = snapshot.products[1].quota;
  const monthly: typeof quota.pools[number]['windows'][number] = { ...quota.pools[0].windows[0], window_minutes: null, remaining_percent: 0 };
  quota.pools.push({ windows: [monthly] });
  expect(select()).toMatchObject({ candidate: null, reasons: asymmetric.arrayContaining([`opencode/monthly below 20% until ${throttleReset}`]) });
  monthly.remaining_percent = null;
  expect(select()?.reasons[1]).toBe('opencode quota unknown; not selected');
  monthly.remaining_percent = 0;
  quota.pools[0].windows[0].remaining_percent = 0;
  quota.pools[0].windows[0].resets_at = '2026-11-13T00:30:00Z';
  await runtime.withThrottle(config, 'example', () => {
    expect(runtime.candidateLaunch(config, 'example', 'implementer')?.reasons[1]).toContain('opencode/monthly');
    vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
    monthly.remaining_percent = 90;
    monthly.resets_at = '2026-12-13T01:00:00Z';
    quota.pools[0].windows[0].remaining_percent = 90;
    quota.pools[0].windows[0].resets_at = '2026-11-13T06:00:00Z';
    expect(observedCandidate(config)).toBeNull();
    quota.observed_at = throttleReset;
    expect(observedCandidate(config)).toEqual(second);
  });
});

it('requires observed fresh quota for each provider and applies explicit window thresholds', () => {
  const { config, snapshot, select } = setup();
  const provider = config.capacity.throttle!.providers.codex!;
  provider.windows.push({ ...provider.windows[0], windowMinutes: 10080, thresholds: [{ id: 'weekly', belowPercent: 30, recoverPercent: 35, strategy: 'notify' }] });
  const quota = snapshot.products[0].quota;
  quota.pools[0].windows.push({ ...quota.pools[0].windows[0], window_minutes: 10080, remaining_percent: 80 });
  quota.pools[0].windows[0].remaining_percent = 80;
  expect(select()?.candidate).toEqual(first);
  provider.windows[1].thresholds[0].belowPercent = 10;
  expect(select()?.candidate).toEqual(first);
  quota.status = 'unknown';
  expect(select()?.candidate).toBeNull();
  quota.status = 'available';
  quota.observed_at = null;
  expect(select()?.candidate).toBeNull();
  quota.observed_at = new Date(throttleNow + 1).toISOString();
  expect(select()?.candidate).toBeNull();
  quota.observed_at = new Date(throttleNow).toISOString();
  quota.pools = [];
  expect(select()?.candidate).toBeNull();
  snapshot.products = [];
  expect(select()?.candidate).toBeNull();
});

it('keeps an expired observed pool unknown even alongside a healthy pool of the same duration', () => {
  const { snapshot, select } = setup();
  const windows = snapshot.products[0].quota.pools[0].windows;
  windows[0].remaining_percent = 80;
  const expired = { ...windows[0], resets_at: new Date(throttleNow - 1).toISOString() };
  windows.push(expired);
  expect(select()?.candidate).toEqual(second);
  expired.resets_at = throttleReset;
  expired.state = 'expired_window';
  expect(select()?.candidate).toEqual(second);
  expired.state = 'open';
  expect(select()?.candidate).toEqual(first);
});

it('uses the chosen T3 launch instance selector and isolates thresholds for instances of the same driver', async () => {
  const { config, snapshot } = setup();
  const firstInstance = { ...first, provider: 'codex-work' };
  const secondInstance = { ...first, provider: 'codex-backup' };
  Object.assign(config.profiles, { first: firstInstance, second: secondInstance });
  config.roles.reviewer.candidates = ['second'];
  snapshot.source = 'ade';
  snapshot.ade = 't3';
  snapshot.products = [
    { ...snapshot.products[0], scope: { host: 'fixture-environment', account: firstInstance.provider } },
    { ...snapshot.products[1], product: 'codex', scope: { host: 'fixture-environment', account: secondInstance.provider } },
  ];
  const assertCooldown = () => {
    const launch = runtime.candidateLaunch(config, 'example', 'implementer');
    expect(launch?.candidate?.provider).toBe('codex-backup');
    expect(launch?.reasons).toEqual([`codex/300 below 20% until ${throttleReset}`]);
  };
  await runtime.withThrottle(config, 'example', assertCooldown);
  const window = snapshot.products[0].quota.pools[0].windows[0];
  window.remaining_percent = 95;
  vi.mocked(Date.now).mockReturnValue(throttleNow + 1000);
  snapshot.products[0].quota.observed_at = new Date(Date.now()).toISOString();
  await runtime.withThrottle(config, 'example', assertCooldown);
  await runtime.withThrottle(config, 'example', () => {
    expect(runtime.candidateLaunch(config, 'example', 'reviewer')?.candidate).toEqual(secondInstance);
  });
  await runtime.withThrottle(config, 'example', assertCooldown);
  vi.mocked(Date.now).mockReturnValue(Date.parse(throttleReset));
  snapshot.products[0].quota.observed_at = throttleReset;
  window.resets_at = '2026-11-13T06:00:00Z';
  await runtime.withThrottle(config, 'example', () => {
    expect(observedCandidate(config)).toEqual(firstInstance);
  });
  config.profiles.first = first;
  config.profiles.second = secondInstance;
  snapshot.products[1].quota.freshness = 'last_known';
  await runtime.withThrottle(config, 'example', () => {
    expect(observedCandidate(config)).toBeNull();
  });
});

function setupOrca(provider: 'cursor' | 'antigravity', model: string, account: string) {
  const { config, snapshot, select } = setup();
  const profile = { provider, model };
  config.profiles.first = profile;
  config.roles.implementer.candidates = ['first'];
  config.capacity.throttle!.providers[provider] = config.capacity.throttle!.providers.codex;
  snapshot.source = 'ade';
  snapshot.ade = 'orca';
  snapshot.products = [{ ...throttleSnapshot(80).products[0], product: provider,
    scope: { host: 'local', account, selected_for_launch: true } }];
  return { config, snapshot, select, profile };
}

it('leaves Antigravity candidates unknown when only the Orca host default is verified', () => {
  const { select } = setupOrca('antigravity', 'gemini', 'selected-agy');
  expect(select()?.candidate).toBeNull();
  expect(select()?.reasons).toEqual(['antigravity quota unknown; not selected']);
});

it('uses verified standard Orca Cursor quota only under its registered native parent', () => {
  const { config, snapshot, select, profile } = setupOrca('cursor', 'cursor-model', 'cursor-host-cli');
  snapshot.caller_session = 'verified-parent';
  const binding = bindings.resolveBinding(config, 'coordinator');
  const resolveBinding = bindings.resolveBinding;
  const resolve = vi.spyOn(bindings, 'resolveBinding').mockImplementation((project, key) => key === 'coordinator' ? { ...binding,
    session: { backend: 'orca', surface: 'chat', sessionId: 'verified-parent' } } : resolveBinding(project, key));
  try {
    expect(select()?.candidate).toEqual(profile);
    snapshot.caller_session = 'other-parent';
    expect(select()?.candidate).toBeNull();
    snapshot.caller_session = 'verified-parent';
    snapshot.products[0].scope!.selected_for_launch = false;
    expect(select()?.candidate).toBeNull();
  } finally {
    resolve.mockRestore();
  }
});
