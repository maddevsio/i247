import { onTestFinished } from 'vitest';
import { scheduleFixture } from './schedule-fixture.js';
import { notificationsSchema } from '../../src/notifications/notification-config.js';

export function notificationFixture() {
  const fixture = scheduleFixture('changed');
  onTestFinished(fixture.directory.remove);
  fixture.config.roles.supervisor.human = 'ask';
  fixture.config.projects.example.notifications = notificationsSchema.parse({ channels: {
    owner: { driver: 'telegram', chatIdEnv: 'FIXTURE_CHAT', tokenEnv: 'UNSET_CREDENTIAL_REFERENCE', events: ['message', 'schedule-digest', 'sensor-alert'] },
  } });
  return fixture;
}
