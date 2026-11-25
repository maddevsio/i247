import { resolveBinding } from '../config/state/bindings.js';
import type { FactoryConfig } from '../config/config.js';
import { notificationDriver } from '../notifications/notification-driver.js';
import { type SendDriver } from './schedule-driver.js';
import { queueT3Message } from '../runtime/t3-queue-message.js';

type Project = FactoryConfig;

export function scheduleThread(project: Project, role: string) {
  const thread = resolveBinding(project, role).threadId;
  if (thread) return thread;
  if (role === 'owner' && Object.keys(project.notifications?.channels ?? {}).length) return 'owner';
}

export function scheduleDriver(config: FactoryConfig, role: string, active: boolean, beforeDispatch: () => void, override?: SendDriver): SendDriver {
  if (override) return override;
  return role === 'owner' && Object.keys(config.notifications?.channels ?? {}).length > 0
    ? notificationDriver(config, active ? ['schedule-digest', 'sensor-alert'] : ['schedule-digest'])
    : { send: ({ threadId, message }) => queueT3Message(threadId, message, beforeDispatch) };
}
