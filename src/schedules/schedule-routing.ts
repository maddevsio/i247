import { previewAudiences, type PreviewResult } from './schedule-preview-options.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { FactoryConfig } from '../config/config.js';
import { type DigestMessage, type SendDriver } from './schedule-driver.js';
import { deliverT3Digest, previewT3Digest } from '../runtime/t3-digest-delivery.js';

export function scheduleThread(project: FactoryConfig, role: string) {
  return resolveBinding(project, role).session?.sessionId;
}

type DigestRoute = { id: string; role: string; steer: boolean };

function digestScope(config: FactoryConfig, id: string) {
  return JSON.stringify([config.root, config.id, id]);
}

export async function previewMessage(config: FactoryConfig, route: DigestRoute, message: DigestMessage,
  driver?: SendDriver, preview?: PreviewResult) {
  const proposal = { ...message, status: 'dry-run' as const };
  if (!preview) return proposal;
  const text = driver || resolveBinding(config, route.role).session?.backend === 'orca' ? message.message : await previewT3Digest({
    threadId: message.threadId, text: message.message, scope: digestScope(config, route.id), steer: route.steer,
  });
  if (text === undefined) {
    previewAudiences(preview, [message.role], 'digest already queued');
    return;
  }
  const partial = preview.omittedSensors?.length;
  previewAudiences(preview, [message.role], partial ? 'would send partial digest' : 'would send');
  return { ...proposal, message: text };
}

export function scheduleDriver(config: FactoryConfig, route: DigestRoute, beforeDispatch: () => void, override?: SendDriver): SendDriver {
  if (override) return override;
  const { id, role, steer } = route;
  return { send: ({ threadId, message }) => deliverT3Digest({
    threadId, text: message, scope: digestScope(config, id), steer, beforeDispatch,
    onQueueOnly: () => process.stderr.write(`Schedule ${id}/${role}: T3 backend only supports queue. Use a steer-capable recipient for mid-turn delivery.\n`),
  }) };
}
