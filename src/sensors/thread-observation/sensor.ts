import type { FactoryConfig } from '../../config/config.js';
import { assertProject } from '../../config/project-identity.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { readThreadMetadata } from './thread-reader.js';
import { threadObservationBrief } from './observation.js';

/** Partial coordinator metadata integration; semantic default subjects await topology handoff. */
function observeThread(config: FactoryConfig, project: string) {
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

/** Render the owning sensor result, including unresolved binding and acquisition limits. */
function formatSensorResult(data: ReturnType<typeof observeThread>): string {
  const binding = data.binding;
  const routing = binding
    ? `binding=${binding.provenance}, mismatch=${binding.mismatch}, state=${binding.stateStatus}, liveness=${binding.liveness}; ${binding.recovery ?? ''}`
    : 'binding=unknown';
  const details = data.observation
    ? `${data.brief} ${data.observation.acquisitionReason}; ${data.freshnessPolicy}`
    : `${data.subjectRole}: unknown; ${data.reason}`;
  return `${data.status}: ${details}; ${routing}`;
}

export function threadObservationSensor(config: FactoryConfig, project: string) {
  const facts = observeThread(config, project);
  return { ...facts, brief: formatSensorResult(facts) };
}

/** Command overrides may omit the owning brief; missing output stays unknown. */
export function threadSensorBrief(data: unknown, actNow: boolean | null): string {
  const brief = data !== null && typeof data === 'object' && 'brief' in data && typeof data.brief === 'string'
    ? data.brief : 'unknown; observation brief unavailable';
  return `thread-observation: ${brief} · act-now=${actNow ? 'yes' : 'unknown'}\n`;
}
