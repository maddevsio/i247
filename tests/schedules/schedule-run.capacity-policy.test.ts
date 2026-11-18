import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';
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
      expect(message.message).toContain('codex: unavailable');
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
