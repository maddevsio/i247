import { previewAudiences, type PreviewResult } from './schedule-preview-options.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { FactoryConfig } from '../config/config.js';
import { notificationDriver, previewNotifications } from '../notifications/notification-driver.js';
import { type DigestMessage, type SendDriver } from './schedule-driver.js';
import { deliverT3Digest, previewT3Digest } from '../runtime/t3-digest-delivery.js';

type Project = FactoryConfig;

export function scheduleThread(project: Project, role: string) {
  const thread = resolveBinding(project, role).threadId;
  if (thread) return thread;
  if (role === 'owner' && Object.keys(project.notifications?.channels ?? {}).length) return 'owner';
}

type DigestRoute = { id: string; role: string; active: boolean; steer: boolean };

function ownerChannels(config: FactoryConfig, role: string) {
  return role === 'owner' && Object.keys(config.notifications?.channels ?? {}).length > 0;
}

function digestEvents(active: boolean): ('schedule-digest' | 'sensor-alert')[] {
  return active ? ['schedule-digest', 'sensor-alert'] : ['schedule-digest'];
}

function digestScope(config: FactoryConfig, id: string) {
  return JSON.stringify([config.root, config.id, id]);
}

async function previewScheduleRoute(config: FactoryConfig, route: DigestRoute, digest: DigestMessage, override?: SendDriver) {
  if (override) return { message: override.format?.(digest) ?? digest.message };
  if (ownerChannels(config, route.role)) {
    const destinations = previewNotifications(config, digestEvents(route.active), digest);
    if (destinations.length) return { message: destinations[0].message, destinations };
    return { quiet: 'no notification channel subscribes to this digest' };
  }
  const message = await previewT3Digest({ threadId: digest.threadId, text: digest.message, scope: digestScope(config, route.id),
    steer: route.steer, beforeDispatch: () => {}, onQueueOnly: () => {} });
  return message === undefined ? { quiet: 'digest already queued' } : { message };
}

export async function previewMessage(config: FactoryConfig, route: DigestRoute, message: DigestMessage,
  report: DigestMessage['digest'], driver?: SendDriver, preview?: PreviewResult) {
  const proposal = { ...message, status: 'dry-run' as const };
  if (!preview) return proposal;
  const result = await previewScheduleRoute(config, route, { ...message, digest: report }, driver);
  if (result.message === undefined) {
    previewAudiences(preview, [message.role], result.quiet);
    return;
  }
  const partial = preview.diagnostics?.some(entry => entry.omitted);
  previewAudiences(preview, [message.role], partial ? 'would send partial digest' : 'would send');
  return { ...proposal, ...result };
}

export function scheduleDriver(config: FactoryConfig, route: DigestRoute, beforeDispatch: () => void, override?: SendDriver): SendDriver {
  if (override) return override;
  const { id, role, active, steer } = route;
  return ownerChannels(config, role)
    ? notificationDriver(config, digestEvents(active))
    : { send: ({ threadId, message }) => deliverT3Digest({
      threadId, text: message, scope: digestScope(config, id), steer, beforeDispatch,
      onQueueOnly: () => process.stderr.write(`Schedule ${id}/${role}: T3 backend only supports queue. Use a steer-capable recipient for mid-turn delivery.\n`),
    }) };
}
