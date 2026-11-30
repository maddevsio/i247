import type { projectBoard } from '../board/board.js';
import type { projectTaskFacts } from '../task/task-status.js';
import type { FactoryConfig } from '../config/config.js';
import type { CoreState } from '../config/state/state-schema.js';
import type { throttleCapacity } from '../throttle/throttle-runtime.js';
import type { projectThreadObservation } from './thread-observation/observation.js';
import { selectCandidate } from '../capacity/candidate-selection.js';
import { admissionRefusal } from '../task/task-state.js';
import type { SensorConfig } from '../config/sensor-config.js';
import { createHash } from 'node:crypto';
import type { ScheduleState } from '../schedules/schedule-store.js';
import { teamStatusLine } from '../locales/locale-catalog.js';

const uncertainIssueLimit = 3;

type Task = ReturnType<typeof projectTaskFacts>;
type Board = ReturnType<typeof projectBoard>;
type Runtime = ReturnType<typeof projectThreadObservation>;
type Condition = 'confirmed-opportunity' | 'uncertain-opportunity' | 'planning-need';
type Settings = NonNullable<SensorConfig['teamAdvice']>;
type Advice = { condition: Settings['routes'][number]['condition']; kind: Settings['routes'][number]['advice'];
  role: string; issues: number[]; message: string };
type Input = {
  config: FactoryConfig; settings: Settings; now: number;
  board: Board | null; capacity: Awaited<ReturnType<typeof throttleCapacity>> | undefined; core: CoreState | undefined;
  /** Retained owning projections from the SAME board acquisition, never per-task reads. */
  facts: readonly Task[] | null; runtime: readonly Runtime[] | null;
};
type AdviceMemory = NonNullable<ScheduleState[string]['teamAdvice']>;

function fresh(timestamp: string | null | undefined, input: Input) {
  const age = timestamp ? input.now - Date.parse(timestamp) : NaN;
  return Number.isFinite(age) && age >= 0 && age <= input.config.policy.capacityFreshMs;
}

function currentExecution(task: Task | undefined) {
  const assignment = task?.assignment;
  const execution = task?.execution;
  return assignment?.active && execution?.assignmentId === assignment.id && execution.workCycle === assignment.workCycle
    ? execution : null;
}

function productiveCheckpoint(execution: ReturnType<typeof currentExecution>, input: Input) {
  return execution && fresh(execution.progressedAt, input) && execution.progress && !execution.wait;
}

function workerState(task: Task | undefined, thread: Runtime | undefined, input: Input) {
  const runtime = thread?.queue.runtime;
  if (!task?.requirementsCurrent || !runtime || !fresh(runtime.observedAt, input)) return 'unknown';
  const execution = currentExecution(task);
  const checkpoint = fresh(execution?.progressedAt ?? execution?.startedAt, input);
  if (checkpoint && execution?.wait) return 'wait';
  if (['thread-wait', 'background-wait', 'awaiting-input'].includes(runtime.execution)) return 'wait';
  // Unclassified runtime requests do not prove that this worker is blocked.
  // Active-run and assignment alone prove no productive work. A current substantive owner checkpoint is also required.
  return runtime.execution === 'active-run' && productiveCheckpoint(execution, input)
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

function capacityGap(input: Input, assigned: number) {
  const policy = input.capacity?.throttling?.[input.config.id];
  if (policy?.mode === 'stop') return 'configured capacity stop is active';
  if (policy?.maxImplementers != null && assigned >= policy.maxImplementers) return 'configured implementer cap is reached';
  return 'fresh eligible worker capacity is unconfirmed';
}

function candidateEvidence(row: Board['tasks'][number], input: Input, capacity: boolean, assigned: number, targetKnown: boolean) {
  const facts = input.facts?.find(task => task.issue === row.issue);
  if (row.dependencies.items.some(dependency => !dependency.satisfied) || facts?.advisory.conflicts.state === 'yes') {
    return { state: 'blocked', gaps: [] };
  }
  const gaps = [
    !targetKnown && 'productive worker count is incomplete',
    !row.dependencies.complete && 'dependency status is incomplete',
    !capacity && capacityGap(input, assigned),
    !input.core && 'factory lifecycle and hold state are unknown',
    facts?.advisory.conflicts.state !== 'no' && 'resource conflicts are unverified',
    facts?.advisory.admission.state !== 'yes' && 'admission is unconfirmed',
  ].filter(Boolean);
  return { state: gaps.length ? 'uncertain' : 'confirmed', gaps };
}

function uncertainMessage(issues: number[], input: Input, assigned: number, targetKnown: boolean) {
  const capacity = capacityKnown(input, assigned);
  const details = input.board!.tasks.filter(row => issues.includes(row.issue)).map(row =>
    `#${row.issue}: ${candidateEvidence(row, input, capacity, assigned, targetKnown).gaps.join(', ')}.`);
  return `${details.join(' ')} Decide using the available evidence.`;
}

function advice(condition: Condition, issues: number[], input: Input, assigned: number, targetKnown: boolean): Advice[] {
  const settings = input.settings;
  const message = adviceMessage(condition, issues, input, assigned, targetKnown);
  return settings.routes.filter(route => route.enabled && route.condition === condition).flatMap(route =>
    [...new Set(route.recipients)].map(role => ({ condition, kind: route.advice, role, issues, message })));
}

function adviceMessage(condition: Condition, issues: number[], input: Input, assigned: number, targetKnown: boolean): string {
  switch (condition) {
    case 'confirmed-opportunity': return `Assign ${issues.map(issue => `#${issue}`).join(', ')} or record a concrete deferral.`;
    case 'uncertain-opportunity': return uncertainMessage(issues, input, assigned, targetKnown);
    case 'planning-need': return `Consider independent deliverables or an earlier stable contract handoff toward ${input.settings.desiredProductive} productive workers; avoid artificial fragmentation.`;
  }
}

function assignedWorkers(input: Input) {
  const assigned = new Set(input.board!.workflowAssignments);
  for (const row of input.board!.tasks) {
    if (row.assignment?.active && input.settings.workerRoles.includes(row.assignment.role)) assigned.add(row.issue);
  }
  return assigned.size;
}

function opportunityAdvice(input: Input, assigned: number, team: ReturnType<typeof workers>, targetKnown: boolean) {
  const board = input.board!;
  if (board.workflowAssignments === null) return {};
  const workflowAssignments = new Set(board.workflowAssignments);
  const capacity = capacityKnown(input, assigned);
  const candidates = board.tasks.filter(row => !workflowAssignments.has(row.issue) && !row.assignment?.active && !admissionRefusal(row.labels, input.config.policy))
    .map(row => ({ issue: row.issue, state: candidateEvidence(row, input, capacity, assigned, targetKnown).state }));
  const confirmed = candidates.filter(candidate => candidate.state === 'confirmed').slice(0, 1).map(candidate => candidate.issue);
  const uncertain = candidates.filter(candidate => candidate.state === 'uncertain').slice(0, uncertainIssueLimit).map(candidate => candidate.issue);
  const unconfirmedCondition = uncertain.length ? 'uncertain-opportunity' : 'planning-need';
  const condition: Condition = confirmed.length ? 'confirmed-opportunity' : unconfirmedCondition;
  const issues = confirmed.length ? confirmed : uncertain;
  if (!issues.length && !targetKnown) return {};
  const rows = input.board!.tasks.map(row => {
    const facts = input.facts?.find(task => task.issue === row.issue);
    return [row.issue, row.priority, row.labels, row.dependencies, row.assignment?.id,
      facts?.advisory.conflicts, currentExecution(facts ?? row.facts)?.resources];
  });
  const signature = createHash('sha256').update(JSON.stringify([condition, issues, capacity, rows, team, input.settings])).digest('hex');
  return { opportunity: { condition, issues, signature }, advice: advice(condition, issues, input, assigned, targetKnown) };
}

/** Pure augmentation: no acquisition, persistence, routing lookup, clock read or execution authority. */
export function evaluateTeamAdvice(input: Input) {
  const team = workers(input);
  const productive = team.filter(worker => worker.state === 'productive').length;
  const waiting = team.filter(worker => worker.state === 'wait').length;
  const result = { desiredProductive: input.settings.desiredProductive, hardLimit: input.config.tasks.maxActive ?? null,
    productive: input.board ? productive : null, waiting: input.board ? waiting : null,
    unknown: input.board ? team.length - productive - waiting : null, workers: team,
    opportunity: null as null | { condition: Condition; issues: number[]; signature: string }, advice: [] as ReturnType<typeof advice> };
  if (!input.board || stopped(input.core) || productive >= input.settings.desiredProductive) return result;
  // The existing hard admission ceiling counts assignments, independently of productive work.
  const assigned = assignedWorkers(input);
  if (result.hardLimit !== null && assigned >= result.hardLimit) return result;
  Object.assign(result, opportunityAdvice(input, assigned, team, productive + result.unknown! < result.desiredProductive));
  return result;
}

function responseObservation(input: Input, issues: number[]) {
  const reports = (input.facts ?? []).flatMap(task => {
    const report = task.reported;
    const at = report ? Date.parse(report.at) : NaN;
    if (!task.assignment?.active || !task.requirementsCurrent || !report?.requirementsCurrent || at > input.now) return [];
    return task.slices.filter(slice => issues.includes(slice.issue) && slice.phase === 'blocked').map(slice => ({ at, issue: slice.issue,
      signature: createHash('sha256').update(JSON.stringify([task.assignment!.id, task.assignment!.workCycle, report, slice])).digest('hex') }));
  });
  const latest = reports.sort((a, b) => b.at - a.at).filter((report, index, all) => all.findIndex(item => item.issue === report.issue) === index);
  const signature = latest.length ? createHash('sha256').update(JSON.stringify(latest.map(item => item.signature).sort())).digest('hex') : null;
  const covered = latest.map(report => report.issue);
  return { signature, issues: covered, conditions: signature ? responseConditions(input, covered) : null };
}

function responseConditions(input: Input, issues: number[]) {
  const rows = input.board!.tasks;
  const named = rows.filter(row => issues.includes(row.issue)).map(row => [row.issue, row.labels, row.dependencies, row.assignment?.id, row.facts?.advisory.conflicts]);
  const owners = rows.filter(row => row.assignment?.active).map(row => [row.issue, row.assignment?.id, currentExecution(row.facts)?.resources]);
  return createHash('sha256').update(JSON.stringify([named, owners, capacityKnown(input, owners.length), input.settings.desiredProductive])).digest('hex');
}

function escalation(settings: Settings, issues: number[], role: string): Advice[] {
  const applicable = settings.routes.some(route => route.enabled
    && route.condition === 'persistent-unhandled-opportunity' && route.recipients.includes(role));
  return applicable ? [{ condition: 'persistent-unhandled-opportunity', kind: 'escalate-unhandled', role, issues,
    message: `Still verified opportunity ${issues.map(issue => `#${issue}`).join(', ')}: assign or record a concrete deferral.` }] : [];
}

function adviceMode(condition: string, old: AdviceMemory | undefined, same: boolean, deferred: boolean, failed: boolean, later: boolean) {
  if (deferred) return 'none';
  if (same && failed) return old!.emitted;
  if (!same) return 'initial';
  if (!later) return 'none';
  return condition === 'confirmed-opportunity' && !old?.escalated ? 'escalation' : 'none';
}

function responseDeferred(response: ReturnType<typeof responseObservation>, old: AdviceMemory | undefined) {
  return response.signature !== null && (response.signature !== old?.response || Boolean(response.conditions === old?.responseConditions && old?.deferred));
}

/** One existing due boundary owns this bounded comparison memory; records remain in their canonical task source. */
export function scheduledTeamAdvice(input: Input, team: ReturnType<typeof evaluateTeamAdvice>, previous: ScheduleState[string] | undefined, role: string) {
  const opportunity = team.opportunity;
  if (!opportunity) return { evaluation: team, memory: undefined, freshAdvice: false };
  const old = previous?.teamAdvice;
  const same = old?.conditions === opportunity.signature;
  const response = responseObservation(input, opportunity.issues);
  const deferred = responseDeferred(response, old);
  const remaining = opportunity.issues.filter(issue => !deferred || !response.issues.includes(issue));
  const blocked = opportunity.issues.length > 0 && remaining.length === 0;
  const emitted = adviceMode(opportunity.condition, old, same, blocked, Boolean(previous?.failed), Boolean(previous && previous.at < input.now));
  let current: Advice[] = [];
  if (emitted === 'initial') {
    current = advice(opportunity.condition, remaining, input, assignedWorkers(input), team.productive! + team.unknown! < team.desiredProductive);
  } else if (emitted === 'escalation') current = escalation(input.settings, remaining, role);
  const routed = current.filter(item => item.role === role);
  const memory: AdviceMemory = { conditions: opportunity.signature, response: response.signature, responseConditions: response.conditions, deferred,
    escalated: Boolean(same && old?.escalated || emitted === 'escalation'), emitted };
  return { evaluation: { ...team, advice: routed }, memory, freshAdvice: routed.length > 0 };
}

/** One common brief for status and digest consumers; source timestamps remain on their observations. */
export function teamAdviceBrief(team: ReturnType<typeof evaluateTeamAdvice> | undefined) {
  if (!team) return '';
  const clean = (value: string) => value.replace(/[\r\n\t]/g, ' ');
  return [teamStatusLine(team),
    ...team.workers.map(worker => `${clean(worker.owner)} · ${clean(worker.role)} · #${worker.issue}: ${worker.state}`),
    ...team.advice.map(item => item.condition === 'uncertain-opportunity' ? clean(item.message) : `${clean(item.role)}: ${clean(item.message)}`)].join('\n') + '\n';
}
