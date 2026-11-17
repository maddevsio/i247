import type { FactoryConfig } from '../../config/config.js';
import { assertProject } from '../../config/project-identity.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { readThreadMetadata } from './thread-reader.js';
import { threadObservationBrief } from './observation.js';

/** Partial coordinator metadata integration; semantic default subjects await topology handoff. */
export function threadObservationSensor(config: FactoryConfig, project: string) {
  assertProject(config, project);
  const settings = config.sensors?.['thread-observation'];
  const role = config.topology.coordinator;
  if (!settings?.enabled || !settings.audience.length) {
    return { status: 'unknown', subjectRole: role,
      reason: 'Explicit sensor audience required; default semantic audiences await topology integration' };
  }
  const binding = resolveBinding(config, role);
  const resolved = { ...binding, threadId: binding.threadId ?? null };
  if (!config.scheduling || !binding.threadId) {
    return { status: 'unknown', subjectRole: role, binding: resolved,
      reason: binding.recovery ?? 'scheduling.command unavailable; no executable observation' };
  }
  const facts = readThreadMetadata(config.scheduling.command, {
    role, instance: config.id, threadId: binding.threadId, bindingSource: binding.provenance,
  }, () => new Date().toISOString(), 0);
  return { status: 'partial', subjectRole: role, binding: resolved,
    freshnessPolicy: 'point-observation-only; no retained observation reuse',
    observation: facts, brief: threadObservationBrief(facts) };
}
