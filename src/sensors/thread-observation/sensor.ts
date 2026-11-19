import { defaultSensorTimeoutMs } from '../../config/sensor-config.js';
import { currentWorkerRoster } from './current-roster.js';
import type { SensorConfig } from '../../config/sensor-config.js';
import type { FactoryConfig } from '../../config/config.js';
import { assertProject } from '../../config/project-identity.js';
import { observationSubjects, observationAudience } from './subjects.js';
import { readThreadMetadata } from './thread-reader.js';
import { threadObservationBrief } from './observation.js';

/** Acquire only resolved current graph subjects; workers are never selected by global role ID. */
function observeThread(config: FactoryConfig, subject: ReturnType<typeof observationSubjects>[number], policy: SensorConfig['threadObservation'], remaining: number) {
  const { role, key, binding, placement } = subject;
  const resolved = { ...binding, threadId: binding.threadId ?? null };
  if (!config.scheduling || !binding.threadId || remaining <= 0) {
    return { status: 'unknown', subjectRole: role, key, placement, binding: resolved,
      reason: binding.recovery ?? (remaining <= 0 ? 'Thread observation deadline elapsed' : 'scheduling.command unavailable; no executable observation') };
  }
  const facts = readThreadMetadata(config.scheduling.command, {
    role, instance: key, threadId: binding.threadId, bindingSource: binding.provenance,
  }, () => new Date().toISOString(), policy?.freshnessMs ?? 0, policy?.contextSourcePath, remaining);
  return { status: 'partial', subjectRole: role, key, placement, binding: resolved,
    freshnessPolicy: `freshnessMs=${policy?.freshnessMs ?? 0}; no retained observation reuse`,
    contextSource: facts.capabilities.context,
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

export function threadObservationSensor(config: FactoryConfig, project: string, board?: Parameters<typeof currentWorkerRoster>[1]) {
  assertProject(config, project);
  const settings = config.sensors?.['thread-observation'];
  const audience = observationAudience(config, settings?.audience ?? []);
  if (!settings?.enabled || !audience.length) {
    return { status: 'unknown', subjectRole: null,
      brief: 'unknown; explicit configured standalone audience required; binding=unknown', audience, subjects: [] };
  }
  const workers = settings.threadObservation?.workerRoles ?? [];
  const deadline = Date.now() + (settings.timeoutMs ?? defaultSensorTimeoutMs);
  const roster = board === undefined ? undefined : currentWorkerRoster(config, board, deadline);
  const selected = roster ? [...observationSubjects(config, true), ...roster.subjects] : observationSubjects(config);
  const subjects = selected.map(subject => {
    const facts = observeThread(config, subject, settings.threadObservation, deadline - Date.now());
    const worker = workers.includes(subject.role) && subject.placement.placement === 'delegate';
    return { ...facts, ...('issue' in subject ? { issue: subject.issue as number } : {}), worker, actionable: !worker || (facts.observation?.queue.runtime?.pendingRuntimeRequests ?? 0) > 0,
      recipientRole: worker ? subject.recipientRole : null,
      recipientThreadId: worker ? subject.recipientThreadId : null, brief: formatSensorResult(facts) };
  });
  const queueThreshold = settings.thresholds.find(threshold => threshold.path === 'observation.queue.visibleQueuedCount')?.above ?? null;
  return { ...subjects.find(subject => !subject.worker), status: 'partial', audience, subjects, ...(roster ? { rosterComplete: roster.complete, queueThreshold } : {}),
    brief: subjects.map(subject => subject.brief).join('; ') };
}

/** Command overrides may omit the owning brief; missing output stays unknown. */
export function threadSensorBrief(data: unknown, actNow: boolean | null): string {
  const brief = data !== null && typeof data === 'object' && 'brief' in data && typeof data.brief === 'string'
    ? data.brief : 'unknown; observation brief unavailable';
  return `thread-observation: ${brief} · act-now=${actNow ? 'yes' : 'unknown'}\n`;
}

/** Worker observations travel only to their receipt-backed owning coordinator when actionable. */
export function threadObservationForAudience(raw: unknown, role?: string) {
  const data = raw as ReturnType<typeof threadObservationSensor>;
  if (!data || !Array.isArray(data.subjects) || !data.subjects.length) return raw;
  const subjects = data.subjects.filter(subject => !subject.worker || ('rosterComplete' in data || subject.actionable) && subject.recipientRole === role);
  return { ...data, subjects, brief: subjects.length ? subjects.map(subject => subject.brief).join('; ')
    : 'unknown; no actionable subjects for this audience' };
}
