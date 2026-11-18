import { expect, it } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import * as files from 'node:fs';

it('refuses overlap, bad state, missing configuration and missing destinations', async () => {
  const { config, directory } = scheduleFixture();
  try {
    await expect(runSchedules(config, 'absent')).rejects.toThrow('identity mismatch');
    const settings = config.scheduling;
    delete config.scheduling;
    await expect(runSchedules(config, 'example')).rejects.toThrow('no scheduling');
    config.scheduling = settings;
    const store = scheduleStore(directory.path);
    store.lock();
    expect(() => store.lock()).toThrow('Schedule overlap');
    await expect(runSchedules(config, 'example')).rejects.toThrow('overlap');
    store.release();
    files.writeFileSync(directory.path + '/.state/schedule.json', 'bad');
    await expect(runSchedules(config, 'example')).rejects.toThrow();
    files.writeFileSync(directory.path + '/.state/schedule.json', '{}');
    delete settings!.threads.supervisor;
    await expect(runSchedules(config, 'example')).rejects.toThrow('no thread');
    store.lock(); store.release();
  } finally { directory.remove(); }
});

it('round-trips bounded advice comparison memory alongside legacy receipts and refuses malformed signatures', () => {
  const { directory } = scheduleFixture();
  const store = scheduleStore(directory.path);
  const key = JSON.stringify(['quota', 'coordinator', 'thread-c']);
  const original = { at: 10, data: 'observed digest', active: false, failed: false, known: { codex: { at: 5, data: 'available' } } };
  try {
    store.save({ [key]: original });
    expect(store.read()).toEqual({ [key]: original });
    const teamAdvice = { conditions: 'a'.repeat(64), response: 'b'.repeat(64), responseConditions: 'c'.repeat(64), deferred: true,
      escalated: false, emitted: 'none' as const };
    store.save({ [key]: { ...original, teamAdvice } });
    expect(store.read()[key]).toEqual({ ...original, teamAdvice });
    files.writeFileSync(directory.path + '/.state/schedule.json', JSON.stringify({ [key]: { ...original, teamAdvice: { ...teamAdvice, response: 'oversized'.repeat(1000) } } }));
    expect(() => store.read()).toThrow();
  } finally { directory.remove(); }
});
