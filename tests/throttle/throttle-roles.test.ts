import * as test from 'vitest';
import { currentThrottle, throttleCapacity, throttleQueueLimit, withThrottle } from '../../src/throttle/throttle-runtime.js';
import { renderCapacity } from '../../src/output/capacity.js';
import { throttleScenario } from '../fixtures/throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
test.beforeEach(() => { scenario = throttleScenario(); });
test.afterEach(() => { scenario.close(); });

test.it('coordination-provider narrow leaves other implementers and CI lanes unchanged and names affected roles', async () => {
  const { config } = scenario;
  const policy = config.projects.example.capacity.throttle!;
  policy.providers.claude = policy.providers.codex;
  delete policy.providers.codex;
  const snapshot = await scenario.collect(config, 'example');
  snapshot.products[0].product = 'claude';
  await withThrottle(config, 'example', async () => {
    test.expect(currentThrottle(config, 'example')).toMatchObject({ mode: 'normal', maxImplementers: null,
      reasons: test.expect.arrayContaining([test.expect.objectContaining({ affectedRoles: [], cap: null })]) });
    test.expect(throttleQueueLimit(config, 'example', 8)).toBe(8);
    test.expect(renderCapacity(await throttleCapacity(config, 'example'))).toContain('roles: none');
  });
});

test.it('implementer-provider narrow caps its roles, leaves CI alone and follows profile changes', async () => {
  const { config } = scenario;
  await withThrottle(config, 'example', () => {
    test.expect(currentThrottle(config, 'example')).toMatchObject({ mode: 'narrow', maxImplementers: 1,
      reasons: test.expect.arrayContaining([test.expect.objectContaining({ affectedRoles: ['implementer'] })]) });
    test.expect(throttleQueueLimit(config, 'example', 8)).toBe(8);
    config.profiles.default.provider = 'opencode';
    test.expect(currentThrottle(config, 'example')).toBeUndefined();
  });
  await withThrottle(config, 'example', () => {
    test.expect(currentThrottle(config, 'example')).toMatchObject({ mode: 'normal', maxImplementers: null });
  });
});

test.it('reports stop roles and retains their last-known restriction when quota becomes unknown', async () => {
  const { config } = scenario;
  config.roles.implementer.profile = 'coordinator';
  const snapshot = await scenario.collect(config, 'example');
  snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 4;
  await withThrottle(config, 'example', () => {
    test.expect(currentThrottle(config, 'example')!.reasons.at(-1)).toMatchObject({ strategy: 'stop', affectedRoles: ['reviewer', 'acceptor', 'observer'] });
  });
  snapshot.products[0].quota.pools = [];
  await withThrottle(config, 'example', () => {
    test.expect(currentThrottle(config, 'example')).toMatchObject({ mode: 'stop', reasons: test.expect.arrayContaining([test.expect.objectContaining({ freshness: 'last_known' })]), unknown: ['codex/300'] });
  });
});
