import { resetTime } from '../../src/capacity/render-capacity.js';
import { assert, expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';
import { failedQuota, observedQuota, quotaWindow } from '../../src/capacity/quota.js';
import { selectCandidate } from '../../src/capacity/candidate-selection.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { renderSense, sense, senseSnapshots } from '../../src/sensors/sense.js';
import * as sensorProcess from '../../src/sensors/sensor-process.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { throttleNow, throttleReset, throttleSnapshot } from '../fixtures/throttle-fixture.js';

const audience = ['supervisor', 'coordinator'];
const weeklyReset = '2026-11-20T00:00:00.000Z';

function quotaScenario() {
  mockSharedSensorWorker();
  const { config, directory } = scheduleFixture('changed');
  const quota = config.scheduling!.schedules.quota;
  assert(quota.backend === 'i247');
  quota.audience = ['supervisor'];
  quota.contents.sensors = ['capacity'];
  config.roles.supervisor.language = 'en';
  config.sensors = { capacity: sensorConfigSchema.parse({ audience }) };
  const factory = readTrackedConfig('i247.yaml');
  config.capacity.throttle = factory.capacity.throttle;
  config.roles.implementer.candidates = factory.roles.implementer.candidates;
  config.profiles = factory.profiles;
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  const snapshot = throttleSnapshot();
  snapshot.products = [
    { product: 'codex', quota: observedQuota('codex.app_server.account_rate_limits_read', [{ windows: [quotaWindow(10080, 10, weeklyReset)] }], true) },
    { product: 'opencode', quota: observedQuota('opencode.zen_go_usage', [{ windows: [quotaWindow(300, 20, throttleReset), quotaWindow(10080, 100, weeklyReset)] }], null) },
    { product: 'kimi', quota: failedQuota('credentials_unavailable') },
  ];
  const collect = vi.spyOn(capacity, 'capacitySnapshot').mockResolvedValue(snapshot);
  return { config, snapshot, collect, close: () => { vi.restoreAllMocks(); directory.remove(); } };
}

it('reports the same exhausted OpenCode 7d observation to both roles and the due quota digest', async () => {
  const { config, snapshot, collect, close } = quotaScenario();
  const sent: DigestMessage[] = [];
  try {
    for (const role of audience) {
      const report = await sense(config, config.id, 'capacity', role);
      expect(report.sensors[0]).toMatchObject({ data: { ...snapshot,
        capacityRestrictions: [{ windowMinutes: 10080, reset: weeklyReset, action: 'notify' }] }, actNow: false, thresholds: [] });
      const output = renderSense(report);
      expect(output).toContain('opencode ordinary quota restricted 5h 80% left open');
      expect(output).toContain(`OpenCode 7d blocking window, reset ${weeklyReset}, policy action: notify (wait for reset or use a verified eligible alternative)`);
      expect(output).toContain('kimi unknown (credentials_unavailable)');
      expect(output).not.toMatch(/credits|assignment blocked/);
    }
    const options = { driver: { send: (message: DigestMessage) => { sent.push(message); } }, now: () => throttleNow };
    await runSchedules(config, config.id, false, options);
    expect(collect).toHaveBeenCalledTimes(3);
    expect(sent).toHaveLength(1);
    expect(sent[0].digest!.sensors[0].data).toMatchObject(snapshot);
    expect(sent[0].message).toContain('opencode: ordinary quota limited');
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(sent[0].message).toContain(`7d: remaining 0% · reset ${resetTime(weeklyReset, { language: 'en', timezone })}`);
    expect(selectCandidate(config, 'implementer', snapshot, throttleNow)?.candidate?.provider).toBe('opencode');
    await runSchedules(config, config.id, false, { ...options, now: () => throttleNow + 10000 });
    expect(sent).toHaveLength(1);

    const disabled = Object.fromEntries(Object.keys(builtinSensors).map(id => [id, sensorConfigSchema.parse({ enabled: false })]));
    config.sensors = { ...disabled, ...config.sensors, probe: sensorConfigSchema.parse({ command: ['probe'] }) };
    const isolate = vi.spyOn(sensorProcess, 'sensorProcess').mockClear()
      .mockImplementation(async (_config, _project, id) => id === 'capacity' ? snapshot : { count: 1 });
    const bounded = await sense(config, config.id, 'capacity', 'coordinator', { bounded: true });
    expect(bounded.sensors[0].data).toMatchObject({ capacityRestrictions: [{ action: 'notify', windowMinutes: 10080 }] });
    const supplied = await sense(config, config.id, 'capacity', 'coordinator',
      { report: bounded, snapshots: senseSnapshots(config, bounded, undefined, throttleNow) });
    expect(supplied.sensors).toEqual(bounded.sensors);
    expect(isolate).toHaveBeenCalledOnce();
    const full = renderSense(await sense(config, config.id, undefined, 'coordinator'));
    expect(full).toContain('opencode ordinary quota restricted');
    expect(full).toContain('probe: count=1');
  } finally { close(); }
});

it('uses current policy for the action and keeps missing reset and unavailable causes explicit', async () => {
  const { config, snapshot, close } = quotaScenario();
  const openCode = snapshot.products[1].quota;
  try {
    config.capacity.throttle!.providers.opencode!.onThreshold = ['stop'];
    openCode.pools[0].windows[1].resets_at = null;
    const current = () => sense(config, config.id, 'capacity', 'coordinator');
    expect(renderSense(await current())).toContain('OpenCode 7d blocking window, reset unknown, policy action: stop');
    snapshot.products[0].quota.pools[0].windows[0] = quotaWindow(10080, 100, weeklyReset);
    openCode.pools[0].windows[1] = quotaWindow(10080, 99, weeklyReset);
    expect((await current()).sensors[0].data).toMatchObject({ capacityRestrictions: [] });
    snapshot.status = 'unknown';
    snapshot.reason = 'stale';
    snapshot.freshness = 'stale';
    Object.assign(openCode, { status: 'unavailable', freshness: 'last_known', reason: 'rate_limit_backoff' });
    const report = await current();
    expect(report.sensors[0].data).toMatchObject({ capacityRestrictions: [] });
    const output = renderSense(report);
    expect(output).toContain('opencode unavailable (rate_limit_backoff)');
    expect(output).toContain('quota observation: stale');
    expect(output).not.toContain('blocking window');
    delete config.capacity.throttle;
    expect(renderSense(await current())).toContain('opencode unavailable (rate_limit_backoff)');
  } finally { close(); }
});
