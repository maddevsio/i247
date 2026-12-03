import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { throttleSchema } from '../../src/config/throttle-schema.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { scheduleDeclarationSchema } from '../../src/config/schedule-config.js';

it('projects selected credits continuation into SUP detail while retaining CRD and owner contracts', async () => {
  const { config, directory } = scheduleFixture('changed');
  const snapshot = throttleSnapshot(0);
  Object.assign(snapshot.products[0].quota, { ordinary_usage_allowed: false, resets: { available_count: 2, expires_at: [] } });
  snapshot.products[0].quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 101 };
  config.capacity.throttle = throttlePolicy();
  config.capacity.throttle.providers.codex!.onThreshold = ['credits', 'reset'];
  config.sensors = {
    capacity: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(require("fs").readFileSync("capacity.json","utf8"))'] }),
    load: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(JSON.stringify({ value: 1 }))'] }),
  };
  config.scheduling!.threads.owner = 'owner-thread';
  config.notifications = { channels: { owner: { driver: 'telegram', events: ['schedule-digest'], tokenEnv: 'UNUSED', chatIdEnv: 'UNUSED', timezone: 'Europe/Moscow' } } };
  config.scheduling!.schedules.quota = scheduleDeclarationSchema.parse({ backend: 'i247', owner: 'coordinator',
    timing: { kind: 'interval', intervalSeconds: 10 }, audience: ['supervisor', 'coordinator', 'owner'],
    contents: { kind: 'sensors', sensors: ['capacity', 'load'], condition: 'changed' } });
  writeFileSync(directory.path + '/capacity.json', JSON.stringify(snapshot));
  const sent: DigestMessage[] = [];
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  try {
    await runSchedules(config, 'example', false, { driver: { send: message => { sent.push(message); } }, now: () => 0 });
    expect(sent).toHaveLength(3);
    expect(sent.map(message => message.role)).toEqual(['supervisor', 'coordinator', 'owner']);
    expect(sent[0].message).toContain('обычная квота ограничена; продолжение за кредиты разрешено политикой');
    expect(sent[0].message).not.toContain('Политика разрешает продолжение за кредиты.');
    expect(sent[0].message).toContain('Кредиты 101');
    expect(sent[0].message).toContain('Банк RESET: 2');
    expect(sent[0].message).toContain('Ресурсы · example · Europe/Moscow');
    for (const message of sent.slice(1)) {
      expect(message.message).toContain('codex: credits continuation');
      expect(message.message).not.toContain('credits 101');
      expect(message.capacityDetail).toBe(false);
    }
    expect(sent[0].message).not.toContain('throttle ');
    const data = sent[0].digest!.sensors[0].data as CapacitySnapshot & { throttling: { example: { reasons: { selectedRemedy: string }[] } } };
    expect(data.throttling.example.reasons[0].selectedRemedy).toBe('credits');
    delete config.capacity.throttle;
    writeFileSync(directory.path + '/capacity.json', JSON.stringify(throttleSnapshot(10)));
    await runSchedules(config, 'example', false, { driver: { send: message => { sent.push(message); } }, now: () => 10000 });
    expect(sent).toHaveLength(6);
    expect((sent[3].digest!.sensors[0].data as CapacitySnapshot & { throttling?: unknown }).throttling).toBeUndefined();
  } finally { vi.restoreAllMocks(); directory.remove(); }
});

function scheduledQuota(snapshot: CapacitySnapshot) {
  const { config, directory } = scheduleFixture('changed');
  mockSharedSensorWorker();
  config.sensors = { capacity: sensorConfigSchema.parse({}) };
  config.scheduling!.schedules.quota = scheduleDeclarationSchema.parse({
    backend: 'i247', owner: 'coordinator', audience: ['supervisor', 'coordinator'],
    timing: { kind: 'interval', intervalSeconds: 10 },
    contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' },
  });
  const send = vi.fn<(message: DigestMessage) => void>();
  const pass = (offset: number) => runSchedules(config, 'example', false, { driver: { send }, now: () => throttleNow + offset });
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  vi.spyOn(builtinSensors.capacity, 'read').mockResolvedValue(snapshot);
  return { config, directory, send, pass };
}

it('delivers a new quota decision to both configured roles when a nonzero threshold changes', async () => {
  const snapshot = throttleSnapshot(21);
  const window = snapshot.products[0].quota.pools[0].windows[0];
  const { config, directory, send, pass } = scheduledQuota(snapshot);
  config.capacity.throttle = throttlePolicy();
  try {
    const steps = [
      { at: 0, remaining: 21, expected: ['обычная квота доступна', 'No action required.'] },
      { at: 10000, remaining: 19, expected: ['соблюдай лимит для Codex', 'observe the Codex cap'] },
      { at: 20000, remaining: 18, expected: [] },
      { at: 30000, remaining: 0, expected: ['приостанови новые назначения', 'pause new Codex assignments until'] },
    ];
    for (const { at, remaining, expected } of steps) {
      const before = send.mock.calls.length;
      window.remaining_percent = remaining;
      await pass(at);
      const messages = send.mock.calls.slice(before).map(([message]) => message.message);
      expect(messages).toHaveLength(expected.length);
      expected.forEach((text, index) => { expect(messages[index]).toContain(text); });
    }
  } finally { vi.restoreAllMocks(); directory.remove(); }
});


const notify = { id: 'notify', belowPercent: 10, recoverPercent: 12, strategy: 'notify' };
it.each([
  {
    title: 'reports the effective cap and reset when a lower notify threshold also crossed',
    thresholds: [{ id: 'cap', belowPercent: 20, recoverPercent: 25, strategy: 'narrow', maxImplementers: 1 }, notify],
    partial: false,
    expected: [
      ['соблюдай лимит для OpenCode — 1 исполнителей до указанного сброса'],
      ['observe the OpenCode cap of 1 implementers until 13.11'],
    ],
    forbidden: /Configured action: notify|Настроенное действие: уведомление/,
  },
  {
    title: 'keeps confirmed notify and sends changes to the unresolved stop rule for an unmeasured pool',
    thresholds: [{ ...notify, belowPercent: 20, recoverPercent: 25 }, { id: 'stop', belowPercent: 5, recoverPercent: 8, strategy: 'stop' }],
    partial: true,
    expected: [
      ['Настроенное действие: уведомление.', 'остаток в одном или нескольких пулах не измерен', 'остановка при остатке ниже 5%', 'Решай сам по доступным данным.'],
      ['Configured action: notify.', 'remaining quota in one or more pools is unmeasured', 'stop below 5%', 'Decide using the available evidence.'],
    ],
    forbidden: /pause new OpenCode assignments|приостанови новые назначения/,
  },
])('$title for SUP and CRD', async ({ thresholds, partial, expected, forbidden }) => {
  const snapshot = throttleSnapshot(8);
  const { quota } = snapshot.products[0];
  snapshot.products[0].product = 'opencode';
  const window = quota.pools[0].windows[0];
  window.window_minutes = 10080;
  if (partial) quota.pools.push({ windows: [{ ...window, remaining_percent: null }] });
  const { config, directory, send, pass } = scheduledQuota(snapshot);
  config.capacity.throttle = throttleSchema.parse({ providers: { opencode: { windows: [{ windowMinutes: 10080, thresholds }] } } });
  try {
    await pass(0);
    expect(send.mock.calls.map(([message]) => message.role)).toEqual(['supervisor', 'coordinator']);
    for (const [index, [message]] of send.mock.calls.entries()) {
      for (const phrase of expected[index]) expect(message.message).toContain(phrase);
      expect(message.message).not.toMatch(forbidden);
    }
    if (partial) {
      const rules = config.capacity.throttle.providers.opencode!.windows[0].thresholds;
      rules[1].belowPercent = 6;
      send.mockClear();
      await pass(10000);
      expect(send.mock.calls.map(([message]) => message.role)).toEqual(['supervisor', 'coordinator']);
      expect(send.mock.calls[0][0].message).toContain('остановка при остатке ниже 6%');
      expect(send.mock.calls[1][0].message).toContain('stop below 6%');
      send.mockClear();
      await pass(20000);
      window.remaining_percent = 7;
      await pass(30000);
      expect(send).not.toHaveBeenCalled();
    }
  } finally { vi.restoreAllMocks(); directory.remove(); }
});
