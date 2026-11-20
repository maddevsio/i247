import { z } from 'zod';
import type { SendDriver } from '../../src/schedules/schedule-driver.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { sense } from '../../src/sensors/sense.js';

afterEach(() => vi.useRealTimers());

it('retains bounded latest observations only in the existing scheduled writer, preserving dry-run and STOP', async () => {
  mockSharedSensorWorker();
  const setup = stateInstallation(); setup.store.initialize();
  setup.store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  const recipient = setup.config.topology.entrypoint, coordinator = 'coordinator';
  const cli = join(setup.temp.path, 'metadata.cjs');
  writeFileSync(cli, `console.log(JSON.stringify({thread:{threadId:process.argv[4],activeRunId:null,status:'completed',
pendingRequestCount:0,blockedOnThreadWait:false,pendingBackgroundTasks:[]},messages:[]}));`);
  setup.config.scheduling = schedulingSchema.parse({ command: [process.execPath, cli], threads: { [coordinator]: 'observed', [recipient]: 'recipient' }, alias: '[test]',
    schedules: { context: { backend: 'i247', owner: coordinator, audience: [recipient], timing: { kind: 'interval', intervalSeconds: 1 },
      contents: { kind: 'sensors', sensors: ['thread-observation'], condition: 'changed' } } } });
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: [recipient, coordinator], threadObservation: { freshnessMs: 300000 } }) };
  const path = join(setup.store.directory, 'thread-observation', 'latest.json');
  vi.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z'));
  await sense(setup.config, setup.config.id, 'thread-observation', recipient);
  expect(existsSync(path)).toBe(false);
  await runSchedules(setup.config, setup.config.id, true);
  expect(existsSync(path)).toBe(false);
  const send = vi.fn<SendDriver['send']>();
  await runSchedules(setup.config, setup.config.id, false, { driver: { send } });
  const first = retainedObservation.parse(JSON.parse(readFileSync(path, 'utf8')));
  expect(Object.keys(first.subjects)).toHaveLength(2);
  vi.setSystemTime(new Date('2030-01-01T12:00:02Z'));
  await runSchedules(setup.config, setup.config.id, false, { driver: { send } });
  const second = retainedObservation.parse(JSON.parse(readFileSync(path, 'utf8')));
  expect(Object.keys(second.subjects)).toHaveLength(2);
  expect(second.expiresAt).toBeGreaterThan(first.expiresAt);
  expect(send).toHaveBeenCalledTimes(1);
  const original = readFileSync(path, 'utf8');
  setup.store.update((state, save) => { state!.stop = { active: true, source: 'controlled OWNER stop' }; save(state!); });
  expect(await runSchedules(setup.config, setup.config.id, false, { driver: { send } })).toMatchObject({ messages: [] });
  expect(readFileSync(path, 'utf8')).toBe(original);
});

it.each([true, false])('reports a verified context crossing with queue threshold configured=%s', async configured => {
  const { config, directory } = scheduleFixture('changed');
  const schedule = config.scheduling!.schedules.quota;
  if (schedule.backend !== 'i247') throw new Error('Expected an i247 schedule');
  schedule.contents.sensors = ['thread-observation'];
  const data = { status: 'partial', observation: { context: { fillRatio: 0.9 }, queue: { visibleQueuedCount: null, complete: false } } };
  const fill = { path: 'observation.context.fillRatio', above: 0.8 };
  const queue = { path: 'observation.queue.visibleQueuedCount', above: 2 };
  const settings = sensorConfigSchema.parse({
    command: [process.execPath, '-p', 'process.argv[1]', JSON.stringify(data)],
    audience: ['supervisor', 'coordinator'],
    thresholds: configured ? [fill, queue] : [fill],
  });
  config.sensors = { 'thread-observation': settings };
  const send = vi.fn<SendDriver['send']>();
  const pass = (now: number) => runSchedules(config, config.id, false, { driver: { send }, now: () => now });
  try {
    await pass(0);
    expect(send.mock.calls.map(([message]) => message.role)).toEqual(['supervisor', 'coordinator']);
    const expected = ['не измерено. Решай сам по доступным данным.', 'unmeasured. Decide using the available evidence.'];
    for (const [index, [message]] of send.mock.calls.entries()) {
      expect(message.message).toContain('observation.context.fillRatio=0.9 > 0.8.');
      if (configured) expect(message.message).toContain(`${queue.path}: ${expected[index]}`);
      else expect(message.message).not.toContain(expected[index]);
    }
  } finally { directory.remove(); }
});

const retainedObservation = z.object({ subjects: z.record(z.string(), z.unknown()), expiresAt: z.number() });
