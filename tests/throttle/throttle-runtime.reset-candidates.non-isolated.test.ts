import { mkdirSync, writeFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { resetAccount, withResetStore } from '../../src/capacity/capacity-reset-store.js';
import { throttleSchema } from '../../src/config/throttle-schema.js';
import { candidateLaunch, currentThrottle, withThrottle } from '../../src/throttle/throttle-runtime.js';
import { throttleLines } from '../../src/throttle/throttle-output.js';
import { throttleReset, throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
afterEach(() => scenario.close());

it.each(['unbound', 'pending', 'budget', 'available'] as const)('shares effective reset eligibility with advice: %s', async state => {
  scenario = throttleScenario();
  const config = scenario.config;
  const primary = { provider: 'codex' as const, model: 'configured-primary' };
  const alternate = { provider: 'opencode' as const, model: 'configured-alternate' };
  Object.assign(config.profiles, { primary, alternate });
  config.roles.implementer.candidates = ['primary', 'alternate'];
  const windows = [{ windowMinutes: 300, thresholds: [{ id: 'empty', belowPercent: 5, recoverPercent: 8, strategy: 'stop' }] }];
  config.capacity.throttle = throttleSchema.parse({ providers: {
    codex: { onThreshold: ['reset', 'stop'], keepResets: 1, maxPerWindow: 1, windows }, opencode: { windows },
  } });
  const snapshot = throttleSnapshot(0);
  snapshot.products[0].quota.resets = { available_count: 3, expires_at: [] };
  snapshot.products.push({ ...throttleSnapshot(80).products[0], product: 'opencode' });
  scenario.collect.mockResolvedValue(snapshot);
  const account = resetAccount('codex', 'fixture-account');
  if (state !== 'unbound') {
    mkdirSync(scenario.directory + '/i247/capacity', { recursive: true });
    writeFileSync(scenario.directory + '/i247/capacity/codex.json', JSON.stringify({ binding: account }));
  }
  if (state === 'pending' || state === 'budget') await withResetStore('codex', async (ledger, save) => {
    ledger.attempts.push({ key: 'crossing', window: 'codex/300/' + throttleReset, account, id: 'first',
      state: state === 'pending' ? 'pending' : 'reset', remaining: 3, recovered: state === 'budget' });
    save();
  });
  await withThrottle(config, 'example', () => {
    const status = currentThrottle(config, 'example')!;
    expect(status.mode).toBe(state === 'available' ? 'normal' : 'stop');
    expect(status.reasons[0]).toMatchObject({ strategy: state === 'available' ? 'reset' : 'stop', affectedRoles: ['implementer', 'reviewer', 'acceptor'] });
    const launch = candidateLaunch(config, 'example', 'implementer');
    expect(launch?.candidate).toEqual(state === 'available' ? primary : alternate);
    expect(throttleLines(status).join('\n')).toContain(state === 'available' ? 'selected reset' : 'selected stop; skipped reset');
  });
});
