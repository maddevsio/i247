import { expect, it } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import * as files from 'node:fs';

it('refuses overlap, bad state, missing configuration and missing destinations', async () => {
  const { config, directory } = scheduleFixture();
  try {
    await expect(runSchedules(config, 'absent')).rejects.toThrow('Unknown project');
    const settings = config.projects.example.scheduling;
    delete config.projects.example.scheduling;
    await expect(runSchedules(config, 'example')).rejects.toThrow('no scheduling');
    config.projects.example.scheduling = settings;
    const store = scheduleStore(directory.path);
    store.lock();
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
