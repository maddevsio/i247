import type { FactoryConfig } from '../../config/config.js';
import { assertProject } from '../../config/project-identity.js';
import { observationSubjects, observationAudience } from './subjects.js';
import { readThreadMetadata } from './thread-reader.js';
import { threadObservationBrief } from './observation.js';

/** Acquire only resolved current graph subjects; workers are never selected by global role ID. */
function observeThread(config: FactoryConfig, subject: ReturnType<typeof observationSubjects>[number]) {
  const { role, key, binding, placement } = subject;
  const resolved = { ...binding, threadId: binding.threadId ?? null };
  if (!config.scheduling || !binding.threadId) {
    return { status: 'unknown', subjectRole: role, key, placement, binding: resolved,
      reason: binding.recovery ?? 'scheduling.command unavailable; no executable observation' };
  }
  const facts = readThreadMetadata(config.scheduling.command, {
    role, instance: key, threadId: binding.threadId, bindingSource: binding.provenance,
  }, () => new Date().toISOString(), 0);
  return { status: 'partial', subjectRole: role, key, placement, binding: resolved,
    freshnessPolicy: 'point-observation-only; no retained observation reuse',
    observation: facts, brief: threadObservationBrief(facts) };
}

/** Render the owning sensor result, including unresolved binding and acquisition limits. */
function formatSensorResult(data: ReturnType<typeof observeThread>): string {
  const binding = data.binding;
  const routing = `binding=${binding.provenance}, mismatch=${binding.mismatch}, state=${binding.stateStatus}, liveness=${binding.liveness}; ${binding.recovery ?? ''}`;
  const details = data.observation
    ? `${data.brief} ${data.observation.acquisitionReason}; ${data.freshnessPolicy}`
    : `${data.subjectRole}: unknown; ${data.reason}`;
  return `${data.status}: ${details}; ${routing}`;
}

export function threadObservationSensor(config: FactoryConfig, project: string) {
  assertProject(config, project);
  const settings = config.sensors?.['thread-observation'];
  const audience = observationAudience(config, settings?.audience ?? []);
  if (!settings?.enabled || !audience.length) {
    return { status: 'unknown', subjectRole: config.topology.coordinator,
      brief: 'unknown; explicit configured standalone audience required; binding=unknown', audience, subjects: [] };
  }
  const subjects = observationSubjects(config).map(subject => {
    const facts = observeThread(config, subject);
    return { ...facts, brief: formatSensorResult(facts) };
  });
  return { ...subjects[0], status: 'partial', audience, subjects,
    brief: subjects.length ? subjects.map(subject => subject.brief).join('; ')
      : 'unknown; current task-instance binding unavailable; no global worker role fallback' };
}

/** Command overrides may omit the owning brief; missing output stays unknown. */
export function threadSensorBrief(data: unknown, actNow: boolean | null): string {
  const brief = data !== null && typeof data === 'object' && 'brief' in data && typeof data.brief === 'string'
    ? data.brief : 'unknown; observation brief unavailable';
  return `thread-observation: ${brief} · act-now=${actNow ? 'yes' : 'unknown'}\n`;
}
