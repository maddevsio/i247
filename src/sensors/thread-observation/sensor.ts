import { projectBoard } from '../../board/board.js';
import { defaultSensorTimeoutMs } from '../../config/sensor-config.js';
import { currentWorkerRoster, eligibleWorkerRoles, type WorkerBoard } from './current-roster.js';
import type { SensorConfig } from '../../config/sensor-config.js';
import type { FactoryConfig } from '../../config/config.js';
import { assertProject } from '../../config/project-identity.js';
import { urgentMessagePriorities } from '../../config/task-priority.js';
import { observationSubjects, observationAudience } from './subjects.js';
import { readThreadMetadata } from './thread-reader.js';
import { threadObservationBrief } from './observation.js';

function deliveryGuidance(config: FactoryConfig, facts: Awaited<ReturnType<typeof readThreadMetadata>>) {
  const priorities = urgentMessagePriorities(config.priorities);
  if (!priorities.length || facts.queue.runtime?.execution !== 'active-run') {
    return 'QUEUE for this recipient. STEER requires an observed active turn and an urgent task action.';
  }
  return `QUEUE for routine messages. Consider STEER only for ${config.communication.intents.act} on urgent tasks (${priorities.join(', ')}) that need the active turn's attention. STEER can interrupt tools. Choose the mode explicitly.`;
}

function queueWarning(config: FactoryConfig, facts: Awaited<ReturnType<typeof readThreadMetadata>>, threshold?: number) {
  const count = facts.queue.queuedCount ?? 0;
  if (threshold === undefined || count < threshold) return null;
  return `A new QUEUE message would be behind ${count} pending messages and may be handled late. Avoid additional routine relays. ${deliveryGuidance(config, facts)}`;
}

type ObservationSubject = ReturnType<typeof observationSubjects>[number] | ReturnType<typeof currentWorkerRoster>['subjects'][number];

function readWorkerBoard(config: FactoryConfig, project: string): WorkerBoard | null {
  try { return projectBoard(config, project); }
  catch { return null; }
}

function t3ObservationBinding(binding: ObservationSubject['binding']) {
  const { key, link, stateStatus, provenance, mismatch, registered, liveness, recovery, threadId } = binding;
  return { key, link, stateStatus, provenance, mismatch, liveness, recovery,
    registered: registered?.threadId ? registered : null, threadId: threadId ?? null };
}

/** Acquire only resolved current graph subjects; workers are never selected by global role ID. */
async function observeThread(config: FactoryConfig, subject: ObservationSubject, policy: SensorConfig['threadObservation'], remaining: number, queueDeadline?: number) {
  const { role, key, binding, placement } = subject;
  const resolved = t3ObservationBinding(binding);
  if (!config.scheduling || !binding.threadId || remaining <= 0) {
    return { status: 'unknown', subjectRole: role, key, placement, binding: resolved,
      reason: binding.recovery ?? (remaining <= 0 ? 'Thread observation deadline elapsed' : 'scheduling.command unavailable; no executable observation') };
  }
  const facts = await readThreadMetadata(config.scheduling.command, {
    role, instance: key, threadId: binding.threadId, bindingSource: binding.provenance,
  }, () => new Date().toISOString(), policy?.freshnessMs, policy?.contextSourcePath, remaining, queueDeadline);
  const warning = queueWarning(config, facts, policy?.queueWarningAt);
  return { status: 'partial', subjectRole: role, key, placement, binding: resolved,
    freshnessPolicy: `freshnessMs=${policy?.freshnessMs ?? 0}; no retained observation reuse`,
    contextSource: facts.capabilities.context,
    observation: facts, queueWarning: warning, brief: `${threadObservationBrief(facts)} ${warning ?? deliveryGuidance(config, facts)}` };
}

/** Render the owning sensor result, including unresolved binding and acquisition limits. */
function formatSensorResult(data: Awaited<ReturnType<typeof observeThread>>): string {
  const binding = data.binding;
  const routing = `${binding.link ? binding.link + '; ' : ''}binding=${binding.provenance}, mismatch=${binding.mismatch}, state=${binding.stateStatus}, liveness=${binding.liveness}; ${binding.recovery ?? ''}`;
  const retry = 'Recheck with i247 sense --sensor thread-observation.';
  const details = data.observation
    ? `${data.brief} ${data.observation.acquisitionReason}; ${data.freshnessPolicy}`
    : `${data.subjectRole}: unknown; ${data.reason}`;
  return `${data.status}: ${details}; ${routing} ${retry}`;
}

async function observeSubjects(config: FactoryConfig, selected: Array<ObservationSubject>, policy: SensorConfig['threadObservation'], deadline: number, queueDeadline?: number) {
  const workers = policy?.workerRoles ?? [];
  return Promise.all(selected.map(async subject => {
    const facts = await observeThread(config, subject, policy, deadline - Date.now(), queueDeadline);
    const worker = workers.includes(subject.role) && subject.placement.placement === 'delegate';
    return { ...facts, ...('issue' in subject ? { issue: subject.issue as number } : {}), worker, actionable: !worker || (facts.observation?.queue.runtime?.pendingRuntimeRequests ?? 0) > 0,
      recipientRole: worker ? subject.recipientRole : null,
      recipientThreadId: worker ? subject.recipientThreadId : null, brief: formatSensorResult(facts) };
  }));
}

function selectSubjects(config: FactoryConfig, project: string, deadline: number, board?: WorkerBoard | null, role?: string) {
  const snapshot = board === undefined && eligibleWorkerRoles(config).length && role
    ? readWorkerBoard(config, project) : board;
  const roster = snapshot === undefined ? undefined : currentWorkerRoster(config, snapshot, deadline);
  const workers = roster?.subjects.filter(subject => board !== undefined || subject.recipientRole === role) ?? [];
  return { selected: [...observationSubjects(config), ...workers], roster };
}

export async function threadObservationSensor(config: FactoryConfig, project: string, board?: WorkerBoard | null, queueDeadline?: number, role?: string) {
  assertProject(config, project);
  const settings = config.sensors?.['thread-observation'];
  const audience = observationAudience(config, settings?.audience ?? []);
  if (!settings?.enabled || !audience.length) {
    return { status: 'unknown', subjectRole: null,
      brief: 'unknown; explicit configured standalone audience required; binding=unknown', audience, subjects: [] };
  }
  const deadline = Math.min(Date.now() + (settings.timeoutMs ?? defaultSensorTimeoutMs), queueDeadline ?? Infinity);
  const { selected, roster } = selectSubjects(config, project, deadline, board, role);
  const subjects = await observeSubjects(config, selected, settings.threadObservation, deadline, queueDeadline);
  const queueThreshold = settings.thresholds.find(threshold => threshold.path === 'observation.queue.visibleQueuedCount')?.above ?? null;
  return { ...subjects.find(subject => !subject.worker), status: 'partial', audience, subjects, ...(roster && board !== undefined ? { rosterComplete: roster.complete, queueThreshold } : {}),
    brief: subjects.map(subject => subject.brief).join('; ') };
}

/** Command overrides may omit the owning brief; missing output stays unknown. */
export function threadSensorBrief(data: unknown, actNow: boolean | null): string {
  const brief = data !== null && typeof data === 'object' && 'brief' in data && typeof data.brief === 'string'
    ? data.brief : 'unknown; observation brief unavailable';
  return `thread-observation: ${brief} · act-now=${actNow ? 'yes' : 'unknown'}\n`;
}

/** Current worker observations travel only to their receipt-backed owning coordinator. */
export function threadObservationForAudience(raw: unknown, role?: string) {
  const data = raw as Awaited<ReturnType<typeof threadObservationSensor>>;
  if (!data || !Array.isArray(data.subjects) || !data.subjects.length) return raw;
  const subjects = data.subjects.filter(subject => !subject.worker || ('rosterComplete' in data || typeof subject.issue === 'number' || subject.actionable) && subject.recipientRole === role);
  return { ...data, subjects, brief: subjects.length ? subjects.map(subject => subject.brief).join('; ')
    : 'unknown; no actionable subjects for this audience' };
}
