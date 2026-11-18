import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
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

it('delivers a new quota decision to both configured roles when a nonzero threshold changes', async () => {
  const { config, directory } = scheduleFixture('changed');
  mockSharedSensorWorker();
  const snapshot = throttleSnapshot(21);
  const window = snapshot.products[0].quota.pools[0].windows[0];
  config.capacity.throttle = throttlePolicy();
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
  try {
    const steps = [
      { at: 0, remaining: 21, expected: ['Действие не требуется.', 'No action required.'] },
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
      expect(messages).toEqual(expected.map(text => expect.stringContaining(text)));
    }
  } finally { vi.restoreAllMocks(); directory.remove(); }
});
