import { previewAudiences, type PreviewResult } from './schedule-preview-options.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { FactoryConfig } from '../config/config.js';
import { type DigestMessage, type SendDriver } from './schedule-driver.js';
import { deliverT3Digest, previewT3Digest } from '../runtime/t3-digest-delivery.js';

export function scheduleThread(project: FactoryConfig, role: string) {
  return resolveBinding(project, role).threadId;
}

type DigestRoute = { id: string; role: string; steer: boolean };

function digestScope(config: FactoryConfig, id: string) {
  return JSON.stringify([config.root, config.id, id]);
}

async function previewScheduleRoute(config: FactoryConfig, route: DigestRoute, digest: DigestMessage, override?: SendDriver) {
  if (override) return { message: override.format?.(digest) ?? digest.message };
  const message = await previewT3Digest({ threadId: digest.threadId, text: digest.message, scope: digestScope(config, route.id),
    steer: route.steer });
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
  const partial = preview.omittedSensors?.length;
  previewAudiences(preview, [message.role], partial ? 'would send partial digest' : 'would send');
  return { ...proposal, ...result };
}

export function scheduleDriver(config: FactoryConfig, route: DigestRoute, beforeDispatch: () => void, override?: SendDriver): SendDriver {
  if (override) return override;
  const { id, role, steer } = route;
  return { send: ({ threadId, message }) => deliverT3Digest({
    threadId, text: message, scope: digestScope(config, id), steer, beforeDispatch,
    onQueueOnly: () => process.stderr.write(`Schedule ${id}/${role}: T3 backend only supports queue. Use a steer-capable recipient for mid-turn delivery.\n`),
  }) };
}
