import type { FactoryConfig } from '../config/config.js';
import { notificationDriver } from '../notifications/notification-driver.js';
import { t3CliDriver, type SendDriver } from './schedule-driver.js';

type Project = FactoryConfig['projects'][string];

export function scheduleThread(project: Project, role: string) {
  const thread = project.scheduling!.threads[role];
  if (thread) return thread;
  if (role === 'owner' && Object.keys(project.notifications?.channels ?? {}).length) return 'owner';
}

export function scheduleDriver(config: FactoryConfig, project: string, role: string, active: boolean, override?: SendDriver) {
  if (override) return override;
  return role === 'owner' && Object.keys(config.projects[project].notifications?.channels ?? {}).length > 0
    ? notificationDriver(config, project, active ? ['schedule-digest', 'sensor-alert'] : ['schedule-digest'])
    : t3CliDriver(config.projects[project].scheduling!.command);
}
