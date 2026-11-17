import { afterEach, expect, it } from 'vitest';
import { candidateLaunch, currentThrottle, throttleQueueLimit, withThrottle } from '../../src/throttle/throttle-runtime.js';
import { throttleLines } from '../../src/throttle/throttle-output.js';
import { throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
afterEach(() => scenario.close());
function setup(credits = false) {
  scenario = throttleScenario();
  const config = scenario.config;
  const first = { provider: 'codex' as const, model: 'gpt-6.1-sol', effort: 'high' };
  const alternate = { provider: 'opencode' as const, model: 'configured-alternate' };
  Object.assign(config.profiles, { first, alternate });
  config.roles.implementer.candidates = ['first', 'alternate'];
  const provider = config.capacity.throttle!.providers.codex!;
  config.capacity.throttle!.providers.opencode = { ...provider, onThreshold: ['stop'] };
  const snapshot = throttleSnapshot(0);
  snapshot.products.push({ ...throttleSnapshot(80).products[0], product: 'opencode' });
  if (credits) {
    provider.onThreshold = ['credits', 'stop'];
    snapshot.products[0].quota.pools[0].credits = { has_credits: true, balance: 10, unlimited: false };
  }
  scenario.collect.mockResolvedValue(snapshot);
  return { config, first, alternate, provider, snapshot };
}

it('continues with fresh configured credits and renders no operator action across all observed windows', async () => {
  const { config, first, snapshot } = setup(true);
  const quota = snapshot.products[0].quota;
  quota.pools[0].windows.push({ ...quota.pools[0].windows[0], window_minutes: 10080 });
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')).toMatchObject({ candidate: first, reasons: [] });
    const status = currentThrottle(config, 'example')!;
    expect(status).toMatchObject({ mode: 'normal', maxImplementers: null });
    expect(throttleLines(status).join('\n')).toContain('continue configured profile; no operator action');
    expect(throttleLines(status).join('\n')).not.toContain('stop');
    quota.pools[0].credits!.has_credits = false;
    for (const window of quota.pools[0].windows) window.remaining_percent = 80;
    expect(candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(first);
    // Available credits do not erase an unknown observed window.
    quota.pools[0].windows.push({ ...quota.pools[0].windows[0], window_minutes: null, remaining_percent: null });
    expect(candidateLaunch(config, 'example', 'implementer')?.reasons).toContain('codex quota unknown; not selected');
  });
});

it('keeps notify eligible and selects an authorized alternate for a true scoped stop without reducing CI', async () => {
  const { config, first, alternate, provider } = setup();
  provider.onThreshold = ['notify'];
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(first);
    expect(throttleLines(currentThrottle(config, 'example')).join('\n')).toContain('notice: codex/300');
  });
  provider.onThreshold = ['stop'];
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(alternate);
    expect(currentThrottle(config, 'example')).toMatchObject({ mode: 'stop', reasons: [
      { strategy: 'stop', affectedRoles: ['implementer', 'reviewer', 'acceptor'] }, {}, {},
    ] });
    expect(throttleQueueLimit(config, 'example', 4)).toBe(4);
  });
});

it('retains credits honestly on stale observations without creating a stop or claiming fresh spending', async () => {
  const { config, first, snapshot } = setup(true);
  const quota = snapshot.products[0].quota;
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(first);
  });
  quota.freshness = 'last_known';
  quota.status = 'unknown';
  await withThrottle(config, 'example', () => {
    const launch = candidateLaunch(config, 'example', 'implementer');
    expect(launch?.reasons).toEqual(['codex quota unknown; not selected']);
    const status = currentThrottle(config, 'example')!;
    expect(status.mode).toBe('normal');
    expect(status.reasons.every(reason => reason.freshness === 'last_known' && reason.visibilityOnly && reason.cap === null)).toBe(true);
    const text = throttleLines(status).join('\n');
    expect(text).toContain('last known; availability unresolved; no new spending authorized');
    expect(text).not.toContain('no operator action');
    expect(text).not.toContain('stop');
  });
});

it('applies narrow only to implementation candidates and keeps genuine stop hysteresis on unknown data', async () => {
  const { config, first, alternate, provider, snapshot } = setup();
  provider.onThreshold = ['narrow'];
  config.roles.reviewer.candidates = ['first'];
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(alternate);
    expect(candidateLaunch(config, 'example', 'reviewer')?.candidate).toEqual(first);
  });
  provider.onThreshold = ['stop'];
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')?.candidate).toEqual(alternate);
  });
  snapshot.products[0].quota.status = 'unknown';
  await withThrottle(config, 'example', () => {
    expect(candidateLaunch(config, 'example', 'implementer')?.reasons[0]).toContain('codex/300 below');
    expect(currentThrottle(config, 'example')).toMatchObject({ mode: 'stop', unknown: ['codex/300'] });
  });
});
