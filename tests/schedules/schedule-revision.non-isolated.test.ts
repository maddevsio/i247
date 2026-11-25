import { expect, it } from 'vitest';
import { effectiveScheduleRevision } from '../../src/schedules/schedule-revision.js';
import { notificationsSchema } from '../../src/config/notification-config.js';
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

it('keeps confirmation when explicit delivery defaults match the project defaults', () => {
  const { config, directory } = scheduleFixture();
  try {
    const schedule = config.scheduling!.schedules.quota;
    const role = config.roles.supervisor;
    schedule.audience = ['supervisor', 'owner'];
    config.notifications = notificationsSchema.parse({ channels: { owner: {
      driver: 'telegram', tokenEnv: 'TOKEN_REFERENCE', chatIdEnv: 'CHAT_REFERENCE', events: ['schedule-digest'],
    } } });
    delete role.alias;
    delete role.language;
    const fallback = effectiveScheduleRevision(config, schedule);
    role.alias = 'supervisor';
    role.language = config.language;
    expect(effectiveScheduleRevision(config, schedule)).toBe(fallback);
    expect(effectiveScheduleRevision(config, { ...schedule, backend: 'i247', delivery: 'steer',
      contents: { kind: 'sensors', sensors: ['load'], condition: 'threshold' } })).not.toBe(fallback);
    role.language = config.language === 'en' ? 'ru' : 'en';
    expect(effectiveScheduleRevision(config, schedule)).not.toBe(fallback);
  } finally { directory.remove(); }
});
