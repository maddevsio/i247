import { resolveBinding } from '../config/state/bindings.js';
import type { FactoryConfig } from '../config/config.js';
import { notificationDriver } from '../notifications/notification-driver.js';
import { type SendDriver } from './schedule-driver.js';
import { deliverT3Digest } from '../runtime/t3-digest-delivery.js';

type Project = FactoryConfig;

export function scheduleThread(project: Project, role: string) {
  const thread = resolveBinding(project, role).threadId;
  if (thread) return thread;
  if (role === 'owner' && Object.keys(project.notifications?.channels ?? {}).length) return 'owner';
}

type DigestRoute = { id: string; role: string; active: boolean; steer: boolean };

export function scheduleDriver(config: FactoryConfig, route: DigestRoute, beforeDispatch: () => void, override?: SendDriver): SendDriver {
  if (override) return override;
  const { id, role, active, steer } = route;
  return role === 'owner' && Object.keys(config.notifications?.channels ?? {}).length > 0
    ? notificationDriver(config, active ? ['schedule-digest', 'sensor-alert'] : ['schedule-digest'])
    : { send: ({ threadId, message }) => deliverT3Digest({
      threadId, text: message, scope: JSON.stringify([config.root, config.id, id]), steer, beforeDispatch,
      onQueueOnly: () => process.stderr.write(`Schedule ${id}/${role}: T3 backend only supports queue. Use a steer-capable recipient for mid-turn delivery.\n`),
    }) };
}
