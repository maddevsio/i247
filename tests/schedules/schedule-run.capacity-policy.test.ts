import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { scheduleDeclarationSchema } from '../../src/config/schedule-config.js';

it('adds projected effective policy to the human digest without changing the compact comparison text', async () => {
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
  config.scheduling!.schedules.quota = scheduleDeclarationSchema.parse({ backend: 'i247', owner: config.topology.coordinator,
    timing: { kind: 'interval', intervalSeconds: 10 }, audience: ['owner'],
    contents: { kind: 'sensors', sensors: ['capacity', 'load'], condition: 'changed' } });
  writeFileSync(directory.path + '/capacity.json', JSON.stringify(snapshot));
  const sent: DigestMessage[] = [];
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  try {
    await runSchedules(config, 'example', false, { driver: { send: message => { sent.push(message); } }, now: () => 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0].message).not.toContain('throttle ');
    const data = sent[0].digest!.sensors[0].data as CapacitySnapshot & { throttling: { example: { reasons: { selectedRemedy: string }[] } } };
    expect(data.throttling.example.reasons[0].selectedRemedy).toBe('credits');
    delete config.capacity.throttle;
    writeFileSync(directory.path + '/capacity.json', JSON.stringify(throttleSnapshot(10)));
    await runSchedules(config, 'example', false, { driver: { send: message => { sent.push(message); } }, now: () => 10000 });
    expect(sent).toHaveLength(2);
    expect((sent[1].digest!.sensors[0].data as CapacitySnapshot & { throttling?: unknown }).throttling).toBeUndefined();
  } finally { vi.restoreAllMocks(); directory.remove(); }
});
