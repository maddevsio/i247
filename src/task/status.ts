import { labelsTypeProblem, nativeTypeProblem } from '../task-fields/type-diagnostic.js';
import type { FactoryConfig } from '../config/config.js';
import { readWorkflowTaskState, type WorkflowCandidate, type WorkflowDecisionRevision } from '../runtime/management-state.js';
import { workflowRole } from '../runtime/workflow-role.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { readTaskCandidatePull } from './candidate.js';
import { verifyWorkflowDecisionComment, WorkflowDecisionEvidenceError } from '../publication/workflow-decision-comment.js';
import { isoHourMinute } from '../model/time-units.js';
import { ciSnapshot } from '../ci/ci.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { workflowResult } from '../publication/workflow-admission.js';
import { stalledSignal } from './stalled.js';
import * as commandStorage from '../cli/command-storage.js';
import { unmanagedIssueText, requirementsText as issueRequirements } from '../cli/markdown-source.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskFieldsDriver, type TaskFieldsDriver, type TaskFieldsIssue } from '../task-fields/driver.js';
import { resolvedDecision, decisionsFor } from '../publication/decisions.js';
import { createHash } from 'node:crypto';
import { github, readinessForIssue, type PrObservation } from '../pr/observation.js';
import { z } from 'zod';
import { publicationOwner, pendingPublications } from '../publication/github-body.js';
import { observeTask, observeTaskIntake, type TaskObservation } from './observation.js';
import { admissionRefusal } from './state.js';
import * as taskTemplate from './template.js';
import { evaluateAdvisory } from '../bootstrap/advisory.js';
import { supersedePublications } from '../publication/state.js';
import { currentTaskExecution } from './delegate-start.js';

/** Project canonical ownership and worker declarations; never infer acceptance or running from labels. */
function executionStatus(facts: TaskObservation) {
  const assignments = facts.records.filter(item => item.record.kind === 'assignment');
  if (assignments.length > 1) throw new Error('Multiple assignments require explicit reconciliation; ownership unknown');
  const assigned = assignments[0];
  const assignment = assigned?.record;
  const baseline = executionBaseline(facts);
  if (!assigned || assignment?.kind !== 'assignment') return baseline;
  if (repositoryAlias(assignment.issue) !== repositoryAlias(facts.issue.html_url)) throw new Error('Assignment names a different canonical issue');
  const { common, expected, observed, reported } = executionEvidence(facts, assigned, assignment, baseline);
  if (observed !== expected.hash) return { ...common, phase: '⛔ blocked — requirements changed',
    reason: `MAIN requirements hash ${observed} differs from assigned/reconciled ${expected.hash}.`,
    next: `${assignment.owner} runs i247 task-reconcile --config <config> --role ${assignment.role} --session <assigned-thread> --issue ${facts.issue.number}`,
    trigger: 'New matching owner/cycle requirements-reconcile record', requirements: 'Changed — reconciliation required' };
  if (reported?.record.kind !== 'worker-progress') return { ...common, phase: '⏳ pending — assigned; execution unverified',
    reason: 'Assignment exists; no current owner/cycle progress record proves execution started.',
    next: `${assignment.owner} publishes own actual progress/stop/next trigger; coordinator does not invent running state.`,
    trigger: 'Worker-authored progress record for this assignment/cycle', requirementsCurrent: true, requirements: 'Matched — current MAIN snapshot' };
  if (!reported.record.requirementsHash || reported.record.requirementsHash !== observed) return { ...common, phase: '❔ unknown — worker report unverified',
    reason: 'Worker report is unverified for current requirements.', next: `${assignment.owner} records a result for current requirements.`,
    trigger: 'Worker-authored result for the current requirements', requirementsCurrent: true, requirements: 'Matched — current MAIN snapshot' };
  return { ...common, phase: '⏳ pending — reported work; independent verification required', requirementsCurrent: true, requirements: 'Matched — current MAIN snapshot',
    reason: reported.record.reason, next: reported.record.next, trigger: reported.record.trigger,
    sourceTimestamp: reported.timestamp, sourceRefs: [...common.sourceRefs, reported.url],
    progress: { revision: reported.record.revision, timestamp: reported.timestamp, refs: reported.record.evidence }, slices: reported.record.slices };
}

/** Native closure is an observed disposition, never evidence of passed delivery criteria. */
export function taskStatus(facts: TaskObservation) {
  const status = executionStatus(facts);
  return { ...status, nativeState: facts.issue.state, executionPhase: status.phase,
    ...(facts.issue.state === 'closed' ? { phase: 'Closed — native GitHub issue',
      reason: `GitHub reports this issue closed; closure alone does not prove criteria passed. Reported reason: ${status.reason}`,
      next: `Inspect scoped evidence and decisions before claiming delivery; no new assignment implied. Reported next: ${status.next}`,
      trigger: `Explicit follow-up or reopening, with current ownership reconciled. Reported trigger: ${status.trigger}`,
      sourceTimestamp: facts.issue.updated_at } : {}) };
}

/** Observe one issue with shared task criteria and canonical ownership. */
export function projectTaskStatus(input: Parameters<typeof readinessForIssue>[0], number: number, now = Date.now(), attachments = false, installation?: { factory: FactoryConfig; path: string }) {
  const config = readinessForIssue(input, number);
  const workflow = installation ? observeWorkflowStatus(config, number, installation) : undefined;
  const observation = observeTask(config, number, attachments, workflow !== undefined);
  supersedePublications(config, observation.metadata, undefined, observation.issue.body ?? '');
  const native = taskFieldsDriver(config).readIssue(config.repository, number);
  return { intake: observeTaskIntake(config, observation.issue), native: { parent: native.parent, type: native.issueType, priority: taskFieldsDriver(config).priority(native), blocking: native.blocking.nodes, subIssues: native.subIssues.nodes }, ...(attachments ? { images: observation.images } : {}), ...projectTaskFacts(config, observation, taskFieldsDriver(config).dependencies(native), now,
    number => statusPullSchema.parse(github(`repos/${config.repository}/pulls/${number}`)), native.issueType, workflow),
    ...(workflow ? { workflowCandidate: { pull: workflow.pull, ci: workflow.ci } } : {}) };
}

/** Shared projection for single-task and project-wide observations. */
export function projectTaskFacts(config: ReturnType<typeof readinessForIssue>, observation: TaskObservation, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, now: number,
  observePull: (number: number) => Pick<PrObservation['pull'], 'head' | 'base'> | null, nativeType?: TaskFieldsIssue['issueType'],
  workflow?: ReturnType<typeof observeWorkflowStatus>, activeAssignment: AssignmentProjection | undefined = workflow?.task ? { factory: workflow.factory, task: workflow.task } : undefined) {
  const facts = { ...observation, taskSections: config.taskSections };
  const parent = projectWorkflowAssignment(facts, taskStatus(facts), activeAssignment);
  const metadata = observation.metadata;
  const { pull, candidate, decisions } = projectCandidate(config, parent, metadata, observePull, workflow);
  const { publication, screen } = publicationScreen(metadata, parent);
  const execution = currentTaskExecution(metadata);
  const advisory = taskAdvisory(config, metadata, observation, dependencies, now, execution, activeAssignment);
  const diagnostic = taskDiagnostic(config, observation, parent, advisory, nativeType);

  return { ...screen, ...(diagnostic && parent.nativeState === 'open' ? { reason: diagnostic, next: diagnostic } : {}), ...candidate,
    ...(activeAssignment || workflow ? { workflowAssignment: activeAssignment?.task.assignment ?? null } : {}), dependencies, execution, advisory, stalled: observation.issue.state === 'open' ? stalledSignal(metadata, config.stalled, now) : null,
    commands: statusCommands(metadata),
    ...canonicalTaskState(metadata), decisions, publication,
    criteria: statusCriteria(config, metadata, pull, workflow?.factory.workflow?.management ? Boolean(candidate.candidate && candidate.candidate === pull?.head.sha && parent.requirementsCurrent) : undefined) };
}

function statusCommands(metadata: TaskMetadata) {
  return (metadata?.requests ?? []).flatMap(receipt => {
      const command = receipt.command;
      if (!command) return [];
      const who = `${command.alias} ${command.verb} since ${isoHourMinute(command.startedAt)}`;
      return [{ requestId: receipt.id, ...commandStorage.storedCommand(metadata!, receipt), summary: command.finishedAt === null ? `in flight: ${who}` : `finished: ${who}; end ${command.finishedAt}; exit ${command.exit}` }];
    });
}

function statusCriteria(config: StatusConfig, metadata: TaskMetadata, pull: TaskPull, recorded?: boolean) {
  return config.outcomes.map(({ id, meaning, source, requiredForDelivery }) => ({ id, meaning, source, requiredForDelivery,
    ...(config.workflow && source === 'result' ? { verdict: recorded === undefined
      ? workflowResult(config, metadata, id, pull?.head.sha ?? '', pull?.base?.sha)?.verdict ?? 'unknown'
      : recorded ? 'passed' as const : 'unknown' as const } : {}) }));
}

function projectCandidate(config: StatusConfig, parent: TaskParent, metadata: TaskMetadata, observePull: (number: number) => TaskPull,
  workflow?: ReturnType<typeof observeWorkflowStatus>) {
  const recorded = workflow?.task?.candidate;
  const pr = recorded?.pr ?? legacyPublicationPr(metadata);
  let pull: TaskPull = workflow?.pull ?? null;
  if (!workflow && pr) pull = observePull(pr);
  const rows = decisionRows(config, parent, workflow?.factory.workflow?.management ? null : metadata, pull);
  const decisions = currentWorkflowDecisions(config, parent, pull, rows, workflow);
  return { pull, candidate: pull ? { candidate: recorded?.head ?? pull.head.sha, candidatePr: pr } : {}, decisions };
}

function legacyPublicationPr(metadata: TaskMetadata) {
  return metadata?.requests.findLast(request => request.publication)?.publication?.pr;
}

function currentWorkflowDecisions(config: StatusConfig, parent: TaskParent, pull: TaskPull, rows: DecisionStatus[],
  workflow?: ReturnType<typeof observeWorkflowStatus>) {
  const task = workflow?.task;
  const recorded = task?.candidate;
  if (!task || !recorded || recorded.head !== pull?.head.sha || !parent.requirementsCurrent) return rows;
  const ci = workflow?.ci;
  if (ci?.reason === 'pr_identity_changed') return rows.map(row => ({ ...row, recheck: 'The PR and CI observations differ. Recheck the current candidate.' }));
  const revision = observedDecisionRevision(ci, recorded.head, workflow?.factory.workflow?.management ? pull?.base?.sha : undefined);
  return revision ? observeWorkflowDecisions(config, task, recorded, rows, revision) : rows;
}

function observedDecisionRevision(ci: ReturnType<typeof ciSnapshot> | null | undefined, head: string, observedBase?: string) {
  if (!ci || ci.candidate_sha !== head || !ci.tested_sha) return null;
  if (ci.status !== 'success' && (!observedBase || ci.status === 'stale' || ci.status === 'unavailable')) return null;
  const base = ci.base_sha ?? (ci.identity === 'head' && ci.tested_sha === head ? observedBase : undefined);
  return base ? { base, tested: ci.tested_sha } : null;
}

function observeWorkflowStatus(config: StatusConfig, issue: number, { factory, path }: { factory: FactoryConfig; path: string }) {
  const continuous = factory.t3?.management?.params.issue === undefined;
  const task = readWorkflowTaskState(factory, path, issue, continuous && !factory.workflow?.management);
  if (continuous && !task) return undefined;
  const candidate = task?.candidate;
  if (!candidate) return { factory, task, pull: null, ci: null };
  const expectedRepository = repositoryAlias(config.repository).toLowerCase();
  if (repositoryAlias(candidate.repository).toLowerCase() !== expectedRepository) {
    throw new VerbRefusal('Recorded T3 candidate belongs to another GitHub repository.');
  }
  const pull = readTaskCandidatePull(config, candidate.pr, expectedRepository);
  const ci = observeWorkflowCandidateCi(config, pull);
  return { factory, task, pull, ci };
}

function observeWorkflowCandidateCi(config: StatusConfig, pull: ReturnType<typeof readTaskCandidatePull>) {
  const ci = ciSnapshot(config, { sha: pull.head.sha, pr: String(pull.number) });
  if (ci.identity === 'merge-result' && ci.base_sha
    && (ci.base_sha !== pull.base?.sha || ci.base_ref !== pull.base?.ref)) {
    return { ...ci, status: 'stale' as const, reason: 'pr_identity_changed' };
  }
  return ci;
}

type AssignmentProjection = {
  factory: FactoryConfig;
  task: Pick<NonNullable<ReturnType<typeof readWorkflowTaskState>>, 'assignment' | 'threadId' | 'environment'>;
};

function projectWorkflowAssignment(facts: TaskObservation, parent: TaskParent, workflow?: AssignmentProjection): TaskParent {
  if (!workflow) return parent;
  const { task } = workflow;
  const ownerRole = workflowRole(workflow.factory, 'work.submit');
  const hash = createHash('sha256').update(issueRequirements(facts.issue.body ?? '', facts.taskSections)).digest('hex');
  const requirementsCurrent = hash === task.assignment.requirements;
  const thread = task.threadId && task.environment ? `t3-thread://v2/${task.environment}/${encodeURIComponent(task.threadId)}` : parent.thread;
  const execution = requirementsCurrent ? {
    phase: '⏳ pending — T3 assignment recorded',
    reason: 'SQLite contains the assignment for the current GitHub requirements.',
    next: 'Read the assigned T3 workflow for the current action.',
    trigger: 'A current candidate or workflow decision',
  } : {
    phase: '⛔ blocked — requirements changed',
    reason: 'GitHub requirements differ from this T3 assignment.',
    next: 'Reconcile the approved requirements before continuing the workflow.',
    trigger: 'A current T3 assignment for the approved scope',
  };
  return { ...parent, ...facts.issue.state === 'open' && execution, executionPhase: execution.phase,
    ownerRole, owner: task.threadId ? workflow.factory.roles[ownerRole].alias ?? ownerRole : parent.owner, threadId: task.threadId, thread,
    requirementsCurrent, requirements: requirementsCurrent ? 'Matched — current MAIN snapshot' : 'Changed — reconciliation required',
    sourceRefs: [...parent.sourceRefs, ...task.threadId ? [thread] : []],
  };
}

function observeWorkflowDecisions(config: StatusConfig, state: NonNullable<ReturnType<typeof readWorkflowTaskState>>, candidate: WorkflowCandidate, rows: ReturnType<typeof decisionRows>, revision: WorkflowDecisionRevision) {
  const policies = decisionsFor(config);
  return rows.map(row => {
    const purpose = row.purpose;
    if (purpose !== 'review' && purpose !== 'acceptance') return row;
    const policy = policies[purpose];
    if (!policy) return row;
    const decision = state.decisions.find(value => {
      return value.base === revision.base && value.tested === revision.tested
        && (value.purpose === purpose || (purpose === 'acceptance' && value.purpose === 'acceptance-retry'));
    });
    if (!decision || ![policy.verdicts.positive, policy.verdicts.negative].includes(decision.verdict)) return row;
    try {
      const published = verifyWorkflowDecisionComment(state.assignment, candidate, purpose, {
        ...decision, revision, retry: decision.purpose === 'acceptance-retry', marker: policy.marker, writer: config.bodyWriter,
      });
      return { ...row, decision: {
        verdict: decision.verdict === policy.verdicts.positive ? 'passed' as const : 'failed' as const,
        reason: decision.notes, sha: candidate.head, evidence: [published.html_url], at: published.created_at,
      } };
    } catch (error) {
      if (!(error instanceof WorkflowDecisionEvidenceError)) throw error;
      return { ...row, decision: null, recheck: error.message };
    }
  });
}

type TaskRecord = TaskObservation['records'][number];
type AssignmentRecord = Extract<TaskRecord['record'], { kind: 'assignment' }>;

function executionBaseline(facts: TaskObservation) {
  return  { version: 1, kind: 'task-status', issue: facts.issue.number, title: facts.issue.title, url: facts.issue.html_url,
    source: facts.source, labels: facts.issue.labels.map(l => l.name), phase: '❔ unknown — execution unverified', owner: 'Unassigned', cycle: null as number | null,
    ownerRole: null as string | null, threadId: null as string | null, thread: '❔ unknown — no binding receipt', reason: 'No canonical assignment; labels and header prose do not prove execution.',
    next: 'Coordinator verifies admission and existing parent scope before assigning; do not duplicate an existing assignment.',
    trigger: 'Canonical assignment with reconciled requirements and actual worker receipt',
    sourceTimestamp: null as string | null, sourceRefs: [facts.issue.html_url],
    requirementsCurrent: false, requirements: 'Unknown — no assigned snapshot', progress: null as null | { revision: string; timestamp: string; refs: string[] },
    reported: null as null | { reason: string; next: string; trigger: string; at: string; reference: string; revision: string; requirementsHash: string | null; requirementsCurrent: boolean | null },
    slices: [] as Extract<TaskObservation['records'][number]['record'], { kind: 'worker-progress' }>['slices'] };
}

function executionEvidence(facts: TaskObservation, assigned: TaskRecord, assignment: AssignmentRecord, baseline: ReturnType<typeof executionBaseline>) {
  const related = facts.records.filter(item => 'assignmentRequestId' in item.record
    && item.record.assignmentRequestId === assignment.requestId && item.record.owner === assignment.owner
    && item.record.workCycle === assignment.workCycle && item.id > assigned.id);
  const reconciled = related.findLast(item => item.record.kind === 'requirements-reconcile');
  const expected = reconciled?.record.kind === 'requirements-reconcile' ? reconciled.record.requirements : assignment.requirements;
  const observed = createHash('sha256').update(issueRequirements(facts.issue.body ?? '', facts.taskSections)).digest('hex');
  const binding = related.findLast(item => item.record.kind === 'binding-receipt');
  const reported = related.findLast(item => item.record.kind === 'worker-progress');
  const requirementSource = reconciled ?? assigned;
  const common = { ...baseline, owner: assignment.owner, ownerRole: assignment.role, threadId: binding?.record.kind === 'binding-receipt' ? binding.record.threadId : null, cycle: assignment.workCycle,
    thread: binding?.record.kind === 'binding-receipt' ? binding.record.link : baseline.thread,
    reported: executionReport(reported, observed, expected),
    sourceTimestamp: requirementSource.timestamp,
    sourceRefs: [facts.issue.html_url, assigned.url, requirementSource.url, ...(binding ? [binding.url] : [])] };
  return { common, expected, observed, reported };
}

function executionReport(reported: TaskRecord | undefined, observed: string, expected: { hash: string }) {
  return reported?.record.kind === 'worker-progress' ? { reason: reported.record.reason, next: reported.record.next,
      trigger: reported.record.trigger, at: reported.timestamp, reference: reported.url, revision: reported.record.revision,
      requirementsHash: reported.record.requirementsHash ?? null, requirementsCurrent: reported.record.requirementsHash ? reported.record.requirementsHash === observed && observed === expected.hash : null } : null;
}

type StatusConfig = ReturnType<typeof readinessForIssue>;
type TaskParent = ReturnType<typeof taskStatus>;
type TaskMetadata = TaskObservation['metadata'];
type TaskPull = Pick<PrObservation['pull'], 'head' | 'base'> | null;

type DecisionStatus = Omit<ReturnType<typeof resolvedDecision>, 'decision'> & {
  scope: string; purpose: string;
  decision: ReturnType<typeof resolvedDecision>['decision'] | Pick<NonNullable<ReturnType<typeof resolvedDecision>['decision']>, 'verdict' | 'reason' | 'sha' | 'at' | 'evidence'>;
};

function decisionRows(config: StatusConfig, parent: TaskParent, metadata: TaskMetadata, pull: TaskPull): DecisionStatus[] {
  const decisions = config.outcomes.filter(row => row.source === 'review' || row.source === 'decision').map(row => {
    const purpose = Object.keys(decisionsFor(config)).find(p => decisionsFor(config)[p].criterion === row.id) ?? (row.source === 'review' ? 'review' : 'acceptance');
    return { scope: row.id, purpose, ...resolvedDecision(config, parent.requirementsCurrent ? metadata : null, purpose, row.id, pull?.head.sha ?? metadata?.progress?.sha ?? parent.progress?.revision ?? '', pull?.base?.sha) };
  });
  return decisions;
}

function publicationScreen(metadata: TaskMetadata, parent: TaskParent) {
  const publication = (metadata?.requests.filter(r => r.publication?.status === 'superseded') ?? []).concat(pendingPublications(metadata)).map(r => ({ requestId: r.id, owner: publicationOwner(metadata!, r.id), ...r.publication }));
  const failed = publication.filter(r => r.status === 'pending');
  const screen = parent.nativeState !== 'closed' && parent.requirementsCurrent && failed.length ? { ...parent, phase: '⏳ pending — result recorded; publication incomplete',
    reason: 'Canonical result retained; publication failed or uncertain.', next: `${failed[0].owner.owner} may retry now: ${failed[0].requestId}; retry the same command`,
    trigger: 'Observe current SHA/cycle/requirements, then retry the existing operation; do not create another verdict' } : parent;
  return { publication, screen };
}

function taskAdvisory(config: StatusConfig, metadata: TaskMetadata, observation: TaskObservation, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, now: number, execution: ReturnType<typeof currentTaskExecution>, workflow?: AssignmentProjection) {
  const advisory = evaluateAdvisory({ reference: observation.issue.html_url, assignmentId: metadata?.assignment?.active ? metadata.assignment.id : null, owner: metadata?.assignment?.active ? metadata.assignment.owner : null,
    execution, progressLimitMs: config.progressLimitMs ?? null, dependencies, active: null }, now);
  if (workflow && workflow.factory.t3?.management?.params.issue === undefined) {
    return { ...advisory, admission: { state: 'no' as const, reason: 'active_workflow_assignment',
      references: [observation.issue.html_url], next: 'Read the assigned T3 workflow for the current action.' } };
  }
  // Native dependency admission is known independently of runtime resource/capacity advice.
  if (dependencies.complete && dependencies.items.every(item => item.satisfied)) advisory.admission = { state: 'yes', reason: 'native_dependencies_closed', references: dependencies.items.map(item => item.reference), next: 'Native dependencies satisfied; verify ownership, resource conflicts and runtime capacity before assignment' };
  return advisory;
}

function taskDiagnostic(config: StatusConfig, observation: TaskObservation, parent: TaskParent, advisory: ReturnType<typeof taskAdvisory>, nativeType?: TaskFieldsIssue['issueType']) {
  if (advisory.admission.reason === 'active_workflow_assignment') return null;
  let diagnostic: string | null = null;
  // Existing canonical assignments retain their historical requirements contract.
  const assigned = observation.records.some(item => item.record.kind === 'assignment') || (observation.source === 'workflow-sqlite' && parent.ownerRole !== null);
  if (!assigned) {
    try {
      const source = unmanagedIssueText(observation.issue.body ?? '').trim();
      const locale = taskHeadings(config);
      taskTemplate.taskText(source.trim(), locale, undefined, source.trim().split('\n').at(-1)!.includes('make quick') ? 'quick' : 'full');
    } catch (error) {
      diagnostic = `not a factory task: ${(error as Error).message}; coordinator: task-edit to the template or relabel`;
    }
  }
  const typeProblem = config.tasks?.driver === 'labels' ? labelsTypeProblem(parent.labels)
    : nativeType === null ? nativeTypeProblem : null;
  if (typeProblem) diagnostic = `not a factory task: ${typeProblem}`;
  const refusal = admissionRefusal(parent.labels, config.policy);
  if (diagnostic) advisory.admission = { state: 'no', reason: 'invalid_factory_task', references: [observation.issue.html_url], next: diagnostic };
  else if (refusal) {
    if (refusal.startsWith('backlog')) diagnostic = 'backlog — supervisor moves to ready with task-edit --state auto';
    else diagnostic = refusal.startsWith('ready') ? 'triage: label ready or backlog; coordinator verifies admission' : refusal;
    advisory.admission = { state: 'no', reason: 'state_label_blocks_assignment', references: [observation.issue.html_url], next: diagnostic };
  }

  return diagnostic;
}

function canonicalTaskState(metadata: TaskMetadata) {
  return {
    delivery: metadata?.delivery, executionHistory: metadata?.executionHistory ?? [], bodyVersion: metadata?.version ?? 0, assignment: metadata?.assignment ?? null, assignmentHistory: metadata?.assignmentHistory ?? [], decisionAssignments: metadata?.decisionAssignments ?? []
  };
}

const statusPullSchema = z.object({ head: z.object({ sha: commitShaSchema }), base: z.object({ sha: commitShaSchema }).optional() });
