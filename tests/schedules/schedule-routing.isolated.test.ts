import { expect, it } from 'vitest';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';

it('refuses an owner audience without a thread', async () => {
  const { config, directory } = scheduleFixture();
  config.scheduling!.schedules.quota.audience = ['owner'];
  try {
    await expect(runSchedules(config, 'example')).rejects.toThrow('no thread for owner');
  } finally { directory.remove(); }
});
