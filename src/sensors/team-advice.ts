import type { projectBoard } from '../board/board.js';
import type { projectTaskFacts } from '../task/task-status.js';
import type { FactoryConfig } from '../config/config.js';
import type { CoreState } from '../config/state/state-schema.js';
import type { throttleCapacity } from '../throttle/throttle-runtime.js';
import type { projectThreadObservation } from './thread-observation/observation.js';
import { selectCandidate } from '../capacity/candidate-selection.js';
import { admissionRefusal } from '../task/task-state.js';
import type { SensorConfig } from '../config/sensor-config.js';

type Task = ReturnType<typeof projectTaskFacts>;
type Board = ReturnType<typeof projectBoard>;
type Runtime = ReturnType<typeof projectThreadObservation>;
type Condition = 'confirmed-opportunity' | 'uncertain-opportunity' | 'planning-need';
type Settings = NonNullable<SensorConfig['teamAdvice']>;
type Input = {
  config: FactoryConfig; settings: Settings; now: number;
  board: Board | null; capacity: Awaited<ReturnType<typeof throttleCapacity>> | undefined; core: CoreState | undefined;
  /** Retained owning projections from the SAME board acquisition, never per-task reads. */
  facts: readonly Task[] | null; runtime: readonly Runtime[] | null;
};

function fresh(timestamp: string | null | undefined, input: Input) {
  const age = timestamp ? input.now - Date.parse(timestamp) : NaN;
  return Number.isFinite(age) && age >= 0 && age <= input.config.policy.capacityFreshMs;
}

function currentExecution(task: Task) {
  const assignment = task.assignment;
  const execution = task.execution;
  return assignment?.active && execution?.assignmentId === assignment.id && execution.workCycle === assignment.workCycle
    ? execution : null;
}

function workerState(task: Task | undefined, thread: Runtime | undefined, input: Input) {
  const runtime = thread?.queue.runtime;
  if (!task?.requirementsCurrent || !runtime || !fresh(runtime.observedAt, input)) return 'unknown';
  const execution = currentExecution(task);
  const checkpoint = fresh(execution?.progressedAt ?? execution?.startedAt, input);
  if (checkpoint && execution?.wait) return 'wait';
  if (['thread-wait', 'background-wait', 'awaiting-input', 'runtime-request-wait-unclassified'].includes(runtime.execution)) return 'wait';
  // Active-run and assignment alone prove no productive work. A current substantive owner checkpoint is also required.
  return runtime.execution === 'active-run' && fresh(execution?.progressedAt, input) && execution?.progress && !execution.wait
    ? 'productive' : 'unknown';
}

function workers(input: Input) {
  const seen = new Set<string>();
  return (input.board?.tasks ?? []).flatMap(row => {
    const assignment = row.assignment;
    if (!assignment?.active || !input.settings.workerRoles.includes(assignment.role) || seen.has(assignment.sessionId)) return [];
    seen.add(assignment.sessionId);
    const task = input.facts?.find(task => task.issue === row.issue && task.assignment?.id === assignment.id);
    const thread = input.runtime?.find(thread => thread.subject.threadId === assignment.sessionId && thread.subject.role === assignment.role);
    return [{ issue: row.issue, role: assignment.role, owner: assignment.owner, threadId: assignment.sessionId,
      state: workerState(task, thread, input) }];
  });
}

function stopped(core: CoreState | undefined) {
  return core && (core.stop?.active || core.lifecycle !== 'initialized' || core.recovery.hold
    || core.maintenance || core.relocation || core.restoration);
}

function capacityKnown(input: Input, assigned: number) {
  const snapshot = input.capacity;
  const throttle = snapshot?.throttling?.[input.config.id];
  if (!throttle || throttle.mode === 'stop' || throttle.maxImplementers !== null && assigned >= throttle.maxImplementers) return false;
  return snapshot?.status === 'available' && snapshot.freshness === 'fresh' && fresh(snapshot.observed_at, input)
    && input.settings.workerRoles.some(role => Boolean(selectCandidate(input.config, role, snapshot, input.now, throttle.reasons)?.candidate));
}

function candidateState(row: Board['tasks'][number], input: Input, capacity: boolean) {
  if (row.dependencies.items.some(dependency => !dependency.satisfied)) return 'blocked';
  const facts = input.facts?.find(task => task.issue === row.issue);
  if (facts?.advisory.conflicts.state === 'yes') return 'blocked';
  return row.dependencies.complete && row.dependencies.items.every(dependency => dependency.satisfied)
    && capacity && input.core && facts?.advisory.conflicts.state === 'no'
    && facts.advisory.admission.state === 'yes' ? 'confirmed' : 'uncertain';
}

function advice(condition: Condition, issues: number[], settings: Settings) {
  const named = issues.map(issue => `#${issue}`).join(', ');
  const message = condition === 'confirmed-opportunity' ? `Assign ${named} or record a concrete deferral.`
    : condition === 'uncertain-opportunity' ? `Check dependencies, capacity and resource ownership for ${named} before assignment.`
      : `Consider independent deliverables or an earlier stable contract handoff toward ${settings.desiredProductive} productive workers; avoid artificial fragmentation.`;
  return settings.routes.filter(route => route.enabled && route.condition === condition).flatMap(route =>
    [...new Set(route.recipients)].map(role => ({ condition, kind: route.advice, role, issues, message })));
}

function opportunityAdvice(input: Input, assigned: number) {
  const capacity = capacityKnown(input, assigned);
  const candidates = input.board!.tasks.filter(row => !row.assignment?.active && !admissionRefusal(row.labels, input.config.policy))
    .map(row => ({ issue: row.issue, state: candidateState(row, input, capacity) }));
  const confirmed = candidates.filter(candidate => candidate.state === 'confirmed').slice(0, 1).map(candidate => candidate.issue);
  const uncertain = candidates.filter(candidate => candidate.state === 'uncertain').slice(0, 3).map(candidate => candidate.issue);
  return confirmed.length ? advice('confirmed-opportunity', confirmed, input.settings)
    : uncertain.length ? advice('uncertain-opportunity', uncertain, input.settings)
      : advice('planning-need', [], input.settings);
}

/** Pure augmentation: no acquisition, persistence, routing lookup, clock read or execution authority. */
export function evaluateTeamAdvice(input: Input) {
  const team = workers(input);
  const productive = team.filter(worker => worker.state === 'productive').length;
  const waiting = team.filter(worker => worker.state === 'wait').length;
  const result = { desiredProductive: input.settings.desiredProductive, hardLimit: input.config.tasks.maxActive ?? null,
    productive: input.board ? productive : null, waiting: input.board ? waiting : null,
    unknown: input.board ? team.length - productive - waiting : null, workers: team, advice: [] as ReturnType<typeof advice> };
  if (!input.board || stopped(input.core) || productive >= input.settings.desiredProductive) return result;
  // The existing hard admission ceiling counts assignments, independently of productive work.
  const assigned = input.board.tasks.filter(row => row.assignment?.active && input.settings.workerRoles.includes(row.assignment.role)).length;
  if (result.hardLimit !== null && assigned >= result.hardLimit) return result;
  result.advice = opportunityAdvice(input, assigned);
  return result;
}

/** One common brief for status and digest consumers; source timestamps remain on their observations. */
export function teamAdviceBrief(team: ReturnType<typeof evaluateTeamAdvice> | undefined) {
  if (!team) return '';
  const clean = (value: string) => value.replace(/[\r\n\t]/g, ' ');
  return [`Team: productive=${team.productive ?? 'unknown'} waiting=${team.waiting ?? 'unknown'} unknown=${team.unknown ?? 'unknown'} desired=${team.desiredProductive} hard-limit=${team.hardLimit ?? 'unknown'}`,
    ...team.workers.map(worker => `${clean(worker.owner)} · ${clean(worker.role)} · #${worker.issue}: ${worker.state}`),
    ...team.advice.map(item => `${clean(item.role)}: ${clean(item.message)}`)].join('\n') + '\n';
}
