import { activeRoutePresent, requireIssueOwnership } from './cooperative-ownership.js';
import { isoHourMinute } from '../model/time-units.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { workflowResult } from '../publication/workflow-admission.js';
import { stalledSignal } from './stalled.js';
import * as commandStorage from '../cli/command-storage.js';
import { unmanagedIssueText } from '../cli/markdown-source.js';
import { defaultPolicy, taskLabelEqual } from '../config/policy.js';
import { intakeStatus } from './intake-approval.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskFieldsDriver, type TaskFieldsDriver, type TaskFieldsIssue } from '../task-fields/driver.js';
import { resolvedDecision, decisionsFor } from '../publication/decisions.js';
import { observedRequirements } from '../publication/github-requirements.js';
import { github, readinessForIssue, type PrObservation } from '../pr/observation.js';
import { z } from 'zod';
import { publicationOwner, pendingPublications } from '../publication/github-body.js';
import { observeTask, type TaskObservation } from './observation.js';
import { admissionRefusal, ownershipDiagnosis, unknownOwnership } from './state.js';
import * as taskTemplate from './template.js';
import { evaluateAdvisory } from '../bootstrap/advisory.js';
import { supersedePublications } from '../publication/state.js';
import { currentTaskExecution } from './delegate-start.js';

/** Project canonical ownership and worker declarations; never infer acceptance or running from labels. */
function executionStatus(facts: TaskObservation) {
  const assigned = facts.records.find(item => item.record.kind === 'assignment');
  const assignment = assigned?.record;
  const baseline = executionBaseline(facts);
  if (!assigned || assignment?.kind !== 'assignment') return baseline;
  const { common, expected, observed, reported } = executionEvidence(facts, assigned, assignment, baseline);
  if (observed !== expected.hash) return { ...common, phase: '⛔ blocked — requirements changed',
    reason: changedRequirementsReason(observed, expected),
    next: `${assignment.owner} runs i247 task-reconcile --config <config> --role ${assignment.role} --session <assigned-thread> --issue ${facts.issue.number}`,
    trigger: 'New matching owner/cycle requirements-reconcile record', requirements: 'Changed — reconciliation required' };
  const requirements = 'Matched — current requirements digest';
  if (reported?.record.kind !== 'worker-progress') return { ...common, phase: '⏳ pending — assigned; execution unverified',
    reason: 'Assignment exists; no current owner/cycle progress record proves execution started.',
    next: `${assignment.owner} publishes own actual progress/stop/next trigger; coordinator does not invent running state.`,
    trigger: 'Worker-authored progress record for this assignment/cycle', requirementsCurrent: true, requirements };
  if (!reported.record.requirementsHash || reported.record.requirementsHash !== observed) return { ...common, phase: '❔ unknown — worker report unverified',
    reason: 'Worker report is unverified for current requirements.', next: `${assignment.owner} records a result for current requirements.`,
    trigger: 'Worker-authored result for the current requirements', requirementsCurrent: true, requirements };
  return { ...common, phase: '⏳ pending — reported work; independent verification required', requirementsCurrent: true, requirements,
    reason: reported.record.reason, next: reported.record.next, trigger: reported.record.trigger,
    sourceTimestamp: reported.timestamp, sourceRefs: [...common.sourceRefs, reported.url],
    progress: { revision: reported.record.revision, timestamp: reported.timestamp, refs: reported.record.evidence }, slices: reported.record.slices };
}

function changedRequirementsReason(observed: string | null, expected: { hash: string }) {
  if (observed === null) return 'Issue lacks configured task sections.';
  return `MAIN requirements hash ${observed} differs from assigned/reconciled ${expected.hash}. Check the Issue edit history for the previous requirements.`;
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
export function projectTaskStatus(input: Parameters<typeof readinessForIssue>[0], number: number, now = Date.now(), attachments = false) {
  const config = readinessForIssue(input, number);
  const labels = config.policy && requireIssueOwnership(config.policy, config.repository, number);
  const snapshot = observeTask(config, number, attachments);
  const observation = labels ? { ...snapshot, issue: { ...snapshot.issue, labels } } : snapshot;
  supersedePublications(config, observation.metadata, undefined, observation.issue.body ?? '');
  const native = taskFieldsDriver(config).readIssue(config.repository, number, { explainAdmission: true });
  return { native: { parent: native.parent, type: native.issueType, priority: taskFieldsDriver(config).priority(native), blocking: native.blocking.nodes, subIssues: native.subIssues.nodes }, ...(attachments ? { images: observation.images } : {}), ...projectTaskFacts(config, observation, taskFieldsDriver(config).dependencies(native), now,
    number => statusPullSchema.parse(github(`repos/${config.repository}/pulls/${number}`)), native.issueType) };
}

/** Shared projection for single-task and project-wide observations. */
export function projectTaskFacts(config: ReturnType<typeof readinessForIssue>, observation: TaskObservation, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, now: number,
  observePull: (number: number) => Pick<PrObservation['pull'], 'head' | 'base'> | null, nativeType?: TaskFieldsIssue['issueType']) {
  const parent = taskStatus({ ...observation, taskSections: config.taskSections });
  const metadata = observation.metadata;
  const publicationPr = metadata?.requests.findLast(r => r.publication)?.publication?.pr;
  const pull = publicationPr ? observePull(publicationPr) : null;
  const currentMetadata = parent.requirementsCurrent ? metadata : null;
  const decisions = decisionRows(config, parent, currentMetadata, pull);
  const { publication, screen } = publicationScreen(metadata, parent);
  const execution = currentTaskExecution(metadata);
  const advisory = taskAdvisory(config, metadata, observation, dependencies, now, execution);
  const diagnostic = issueDiagnostic(config, observation, parent, advisory, dependencies, nativeType);

  return { ...screen, ...diagnostic, ...(pull ? { candidate: pull.head.sha, candidatePr: publicationPr } : {}), dependencies, execution, advisory, stalled: observation.issue.state === 'open' ? stalledSignal(metadata, config.stalled, now) : null,
    commands: (metadata?.requests ?? []).flatMap(receipt => {
      const command = receipt.command;
      if (!command) return [];
      const who = `${command.alias} ${command.verb} since ${isoHourMinute(command.startedAt)}`;
      return [{ requestId: receipt.id, ...commandStorage.storedCommand(metadata!, receipt), summary: command.finishedAt === null ? `in flight: ${who}` : `finished: ${who}; end ${command.finishedAt}; exit ${command.exit}` }];
    }),
    ...canonicalTaskState(metadata), decisions, publication,
    criteria: config.outcomes.map(({ id, meaning, source, requiredForDelivery }) => ({ id, meaning, source, requiredForDelivery, ...(config.workflow && source === 'result' ? { verdict: workflowResult(config, currentMetadata, id, pull?.head.sha ?? '', pull?.base?.sha)?.verdict ?? 'unknown' } : {}) })) };
}

function issueDiagnostic(config: StatusConfig, observation: TaskObservation, parent: TaskParent, advisory: ReturnType<typeof taskAdvisory>, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, nativeType?: TaskFieldsIssue['issueType']) {
  if (parent.nativeState !== 'open') return { admissionBlockers: [] as AdmissionBlocker[] };
  const active = observation.metadata?.assignment?.active === true;
  const routeDiagnostic = scopedOwnershipDiagnostic(config.policy, observation.issue.labels, active);
  if (routeDiagnostic) {
    return { ...ownershipBlock(advisory, observation.issue.html_url, routeDiagnostic), admissionBlockers: [
      { reason: 'ownership_unavailable', actor: 'Supervisor', next: routeDiagnostic, state: 'unknown' } satisfies AdmissionBlocker,
    ] };
  }
  if (active) {
    const refusal = admissionRefusal(parent.labels, config.policy);
    if (refusal) advisory.admission = { state: 'no', reason: 'state_label_blocks_assignment', references: [observation.issue.html_url], next: refusal };
    return { admissionBlockers: [] as AdmissionBlocker[] };
  }
  const blockers = taskDiagnostics(config, observation, parent, dependencies, nativeType);
  const ownership = unknownOwnership(parent.labels, config.issueStateLabels?.['in-progress'].name, observation.metadata?.assignment?.active);
  if (ownership) {
    blockers.unshift({ reason: 'ownership_unavailable', actor: 'Supervisor', next: ownershipDiagnosis, state: 'unknown' });
    return { ...ownershipBlock(advisory, observation.issue.html_url), admissionBlockers: blockers };
  }
  const first = blockers[0];
  if (first) {
    advisory.admission = { state: first.state, reason: first.reason, references: [observation.issue.html_url], next: first.next };
    return { reason: first.next, next: first.next, admissionBlockers: blockers };
  }
  return { admissionBlockers: blockers };
}

function ownershipBlock(advisory: ReturnType<typeof taskAdvisory>, issue: string, guidance = ownershipDiagnosis) {
  advisory.admission = { state: 'no', reason: 'ownership_unavailable', references: [issue], next: guidance };
  return { owner: 'Unknown', phase: '⛔ blocked — ownership unverified', reason: guidance, next: guidance };
}

function scopedOwnershipDiagnostic(policy: StatusConfig['policy'], labels: TaskObservation['issue']['labels'], active: boolean) {
  if (!policy?.labelPrefix) return undefined;
  const marked = activeRoutePresent(policy, labels);
  if (active === marked) return undefined;
  return active ? 'Active assignment marker unavailable; retry the original assignment to repair it.' : ownershipDiagnosis;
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
    requirementsCurrent: false, requirements: 'Unknown — no accepted requirements', progress: null as null | { revision: string; timestamp: string; refs: string[] },
    reported: null as null | { reason: string; next: string; trigger: string; at: string; reference: string; revision: string; requirementsHash: string | null; requirementsCurrent: boolean | null },
    slices: [] as Extract<TaskObservation['records'][number]['record'], { kind: 'worker-progress' }>['slices'] };
}

function executionEvidence(facts: TaskObservation, assigned: TaskRecord, assignment: AssignmentRecord, baseline: ReturnType<typeof executionBaseline>) {
  const related = facts.records.filter(item => 'assignmentRequestId' in item.record
    && item.record.assignmentRequestId === assignment.requestId && item.record.owner === assignment.owner
    && item.record.workCycle === assignment.workCycle && item.id > assigned.id);
  const reconciled = related.findLast(item => item.record.kind === 'requirements-reconcile');
  const expected = facts.metadata!.requirements;
  const observed = currentRequirementsHash(facts);
  const binding = related.findLast(item => item.record.kind === 'binding-receipt');
  const reported = related.findLast(item => item.record.kind === 'worker-progress');
  const requirementSource = reconciled!;
  const common = { ...baseline, owner: assignment.owner, ownerRole: assignment.role, threadId: binding?.record.kind === 'binding-receipt' && typeof binding.record.threadId === 'string' ? binding.record.threadId : null, cycle: assignment.workCycle,
    thread: binding?.record.kind === 'binding-receipt' ? binding.record.link : baseline.thread,
    reported: executionReport(reported, observed, expected),
    sourceTimestamp: requirementSource.timestamp,
    sourceRefs: [facts.issue.html_url, assigned.url, requirementSource.url, ...(binding ? [binding.url] : [])] };
  return { common, expected, observed, reported };
}

function currentRequirementsHash(facts: TaskObservation) {
  if (facts.readRequirementsHash) return facts.readRequirementsHash();
  return observedRequirements(facts.issue.body ?? '', facts.taskSections)?.hash ?? null;
}

function executionReport(reported: TaskRecord | undefined, observed: string | null, expected: { hash: string }) {
  return reported?.record.kind === 'worker-progress' ? { reason: reported.record.reason, next: reported.record.next,
      trigger: reported.record.trigger, at: reported.timestamp, reference: reported.url, revision: reported.record.revision,
      requirementsHash: reported.record.requirementsHash ?? null, requirementsCurrent: reported.record.requirementsHash ? reported.record.requirementsHash === observed && observed === expected.hash : null } : null;
}

type StatusConfig = ReturnType<typeof readinessForIssue>;
type TaskParent = ReturnType<typeof taskStatus>;
type TaskMetadata = TaskObservation['metadata'];
type TaskPull = Pick<PrObservation['pull'], 'head' | 'base'> | null;

function decisionRows(config: StatusConfig, parent: TaskParent, metadata: TaskMetadata, pull: TaskPull) {
  const decisions = config.outcomes.filter(row => row.source === 'review' || row.source === 'decision').map(row => {
    const purpose = Object.keys(decisionsFor(config)).find(p => decisionsFor(config)[p].criterion === row.id) ?? (row.source === 'review' ? 'review' : 'acceptance');
    return { scope: row.id, purpose, ...resolvedDecision(config, metadata, purpose, row.id, pull?.head.sha ?? metadata?.progress?.sha ?? parent.progress?.revision ?? '', pull?.base?.sha) };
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

function taskAdvisory(config: StatusConfig, metadata: TaskMetadata, observation: TaskObservation, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, now: number, execution: ReturnType<typeof currentTaskExecution>) {
  const advisory = evaluateAdvisory({ reference: observation.issue.html_url, assignmentId: metadata?.assignment?.active ? metadata.assignment.id : null, owner: metadata?.assignment?.active ? metadata.assignment.owner : null,
    execution, progressLimitMs: config.progressLimitMs ?? null, dependencies, active: null }, now);
  // Native dependency admission is known independently of runtime resource/capacity advice.
  if (dependencies.complete && dependencies.items.every(item => item.satisfied)) advisory.admission = { state: 'yes', reason: 'native_dependencies_closed', references: dependencies.items.map(item => item.reference), next: 'Native dependencies satisfied; verify ownership, resource conflicts and runtime capacity before assignment' };
  return advisory;
}

type AdmissionBlocker = { reason: string; actor: string; next: string; state: 'no' | 'unknown' };

function taskDiagnostics(config: StatusConfig, observation: TaskObservation, parent: TaskParent, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, nativeType?: TaskFieldsIssue['issueType']) {
  const blockers: AdmissionBlocker[] = [];
  const policy = config.policy ?? defaultPolicy;
  const body = observation.issue.body ?? '';
  const ready = parent.labels.some(name => taskLabelEqual(name, policy.taskReadyLabel));
  explainTaskTemplate(blockers, config, body);
  explainTaskType(blockers, config, parent.labels, nativeType);
  const stateBlocked = explainTaskState(blockers, config, policy, parent.labels, ready);
  if (!dependencies.complete) blockers.push({ reason: 'dependency_inventory_unknown', actor: 'Coordinator', next: 'Retry dependency observation.', state: 'unknown' });
  for (const item of dependencies.items.filter(item => !item.satisfied)) {
    blockers.push({ reason: 'dependency_unresolved', actor: 'Coordinator', next: `Verify closure of #${item.number} (observed ${item.state}).`, state: 'no' });
  }
  if (ready && config.trustedApprovers) explainApproval(blockers, config, { number: observation.issue.number, body }, policy.taskReadyLabel, stateBlocked);
  return blockers;
}

function explainTaskTemplate(blockers: AdmissionBlocker[], config: StatusConfig, body: string) {
  try {
    const source = unmanagedIssueText(body).trim();
    taskTemplate.taskText(source, taskHeadings(config), undefined, source.split('\n').at(-1)!.includes('make quick') ? 'quick' : 'full');
  } catch (error) {
    blockers.push({ reason: 'invalid_factory_task', actor: 'Task editor', next: `not a factory task: ${(error as Error).message}; repair the task template`, state: 'no' });
  }
}

function explainTaskType(blockers: AdmissionBlocker[], config: StatusConfig, labels: string[], nativeType?: TaskFieldsIssue['issueType']) {
  if (nativeType !== null) return;
  const tasks = config.tasks ?? config.installation?.tasks;
  const types = tasks?.types ?? ['Task', 'Feature', 'Bug', 'Epic'];
  const typeLabels = labels.filter(name => name.startsWith('type:'));
  const allowed = types.map(type => `type:${type}`).join(', ');
  const found = typeLabels.length ? `Found ${typeLabels.join(', ')}.` : 'Task type label is missing.';
  const next = tasks?.driver === 'labels' ? `${found} Set exactly one configured type label: ${allowed}.` : 'not a factory task: native issue type missing; set a configured GitHub issue type.';
  blockers.push({ reason: 'invalid_factory_task', actor: 'Task editor', next, state: 'no' });
}

function explainTaskState(blockers: AdmissionBlocker[], config: StatusConfig, policy: typeof defaultPolicy, labels: string[], ready: boolean) {
  if (!admissionRefusal(labels, policy)) return false;
  const blockingLabels = [policy.taskBacklogLabel, policy.taskWaitingLabel].filter(label => labels.some(name => taskLabelEqual(name, label)));
  const labelsToRemove = blockingLabels.join(' and ');
  let trustedAction = blockingLabels.length ? `replaces ${labelsToRemove} with ${policy.taskReadyLabel}` : `adds ${policy.taskReadyLabel}`;
  if (ready) trustedAction = `removes ${labelsToRemove} and the existing ${policy.taskReadyLabel}, then adds ${policy.taskReadyLabel} again to record fresh approval`;
  const action = config.trustedApprovers
    ? `After final edits and dependency closure, a trusted approver ${trustedAction} on GitHub (auto can leave the task untriaged).`
    : 'After dependency closure, use task-edit --state auto with an authorized task editor.';
  const facts = [...blockingLabels.map(label => `${label} blocks assignment`), `${policy.taskReadyLabel} is ${ready ? 'present alongside a blocking label' : 'absent'}`];
  blockers.push({ reason: 'state_label_blocks_assignment', actor: config.trustedApprovers ? 'Trusted approver' : 'Task editor', next: `${facts.join('. ')}. ${action}`, state: 'no' });
  return true;
}

function explainApproval(blockers: AdmissionBlocker[], config: StatusConfig, issue: { number: number; body: string }, label: string, stateBlocked: boolean) {
  const retry = `Retry observation of ${label} approval history.`;
  try {
    const approval = intakeStatus(config, issue, label, true);
    if (!approval.reason) return;
    if (!approval.requirements) {
      blockers.push({ reason: 'ready_approval_required', actor: 'Task editor', next: `${approval.reason} Repair the issue requirements before seeking READY approval.`, state: 'no' });
      return;
    }
    const reapply = `A trusted approver (${config.trustedApprovers!.join(', ')}) removes and reapplies ${label} on GitHub after final edits.`;
    const reason = stateBlocked && approval.provenance === 'trusted' ? `The trusted application of ${label} is stale.` : approval.reason;
    const next = stateBlocked && approval.authorId ? reason : `${reason} ${approval.authorId ? reapply : retry}`;
    blockers.push({ reason: 'ready_approval_required', actor: approval.authorId ? 'Trusted approver' : 'Coordinator',
      next, state: approval.authorId ? 'no' : 'unknown' });
  } catch {
    blockers.push({ reason: 'ready_approval_required', actor: 'Coordinator', next: retry, state: 'unknown' });
  }
}

function canonicalTaskState(metadata: TaskMetadata) {
  return {
    delivery: metadata?.delivery, deliveryVerification: metadata?.deliveryVerification, executionHistory: metadata?.executionHistory ?? [], bodyVersion: metadata?.version ?? 0, assignment: metadata?.assignment ?? null, assignmentHistory: metadata?.assignmentHistory ?? [], decisionAssignments: metadata?.decisionAssignments ?? []
  };
}

const statusPullSchema = z.object({ head: z.object({ sha: commitShaSchema }), base: z.object({ sha: commitShaSchema }).optional() });
