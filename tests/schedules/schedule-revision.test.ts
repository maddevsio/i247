import { expect, it } from 'vitest';
import { effectiveScheduleRevision } from '../../src/schedules/schedule-revision.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';

it('keeps the same revision for role and briefing settings unused by a compact schedule', () => {
  const { config, directory } = scheduleFixture();
  try {
    const schedule = config.scheduling!.schedules.quota;
    schedule.audience = ['implementer'];
    const role = config.roles.implementer;
    const compact = effectiveScheduleRevision(config, schedule);
    role.alias = 'local-worker';
    role.language = 'ru';
    config.sensors!.load.briefing = { timeoutMs: 100 };
    expect(effectiveScheduleRevision(config, schedule)).toBe(compact);

    role.permissions.push('supervision.read');
    const detailed = effectiveScheduleRevision(config, schedule);
    expect(detailed).not.toBe(compact);
    role.language = 'en';
    expect(effectiveScheduleRevision(config, schedule)).not.toBe(detailed);
  } finally { directory.remove(); }
});
