import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { boardDigestData } from '../fixtures/digest-fixture.js';
import { workerSubject, workerNow } from '../fixtures/notifications/worker-fixture.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';

vi.mock('node:child_process', { spy: true });

it('projects fresh worker counts from the shared acquired cycle without exposing worker observations to owner or acquiring again', async () => {
  const { config, directory } = scheduleFixture('changed');
  vi.useFakeTimers().setSystemTime(workerNow);
  const settings = config.scheduling!.schedules.quota;
  if (settings.backend !== 'i247') throw new Error('Expected controlled schedule');
  settings.audience = ['supervisor', 'owner'];
  settings.contents.sensors = ['thread-observation', 'board'];
  config.scheduling!.threads.owner = 'owner';
  config.roles.coordinator.alias = 'dispatch';
  config.sensors = {
    'thread-observation': sensorConfigSchema.parse({ command: [process.execPath, '-e', 'fixture-threads'], audience: ['supervisor', 'coordinator', 'owner'], threadObservation: { workerRoles: ['implementer', 'reviewer'], freshnessMs: 1000 } }),
    board: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'fixture-board'], audience: ['owner'] }),
  };
  const subjects = [workerSubject('implementer', 'one'), workerSubject('implementer', 'two'), workerSubject('reviewer', 'review'), workerSubject('implementer', 'one')];
  const raw = { status: 'partial', audience: ['supervisor', 'coordinator'], subjects };
  const before = structuredClone(raw);
  const execute = vi.spyOn(processes, 'execFileSync').mockImplementation((_command, args) => JSON.stringify(args?.includes('fixture-threads') ? raw : boardDigestData()));
  const sent: DigestMessage[] = [];
  try {
    await runSchedules(config, 'example', false, { now: () => workerNow, driver: { send: message => { sent.push(message); } } });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(sent.map(message => [message.role, message.threadId])).toEqual([['supervisor', 'thread-s'], ['owner', 'owner']]);
    const owner = sent[1];
    expect(owner.activeWorkers).toBe(3);
    expect(owner.quotaActors).toEqual(['dispatch']);
    expect(owner.digest!.sensors.map(sensor => sensor.id)).toEqual(['board']);
    expect(humanDigest(owner, 'ru', 'UTC')).toContain('<b>Воркеры</b>\nАктивные: 3');
    expect(raw).toEqual(before);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); directory.remove(); }
});
