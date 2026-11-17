import { workflowResult } from '../publication/workflow-admission.js';
import { stalledSignal, stalledReactionLine } from './task-stalled.js';
import * as commandStorage from '../cli/command-storage.js';
import { unmanagedIssueText, requirementsText as issueRequirements } from '../cli/markdown-source.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { taskHeadings } from '../config/task-headings.js';
import { taskFieldsDriver, type TaskFieldsDriver, type TaskFieldsIssue } from '../task-fields/task-fields-driver.js';
import { resolvedDecision, decisionsFor } from '../publication/decisions.js';
import { createHash } from 'node:crypto';
import { github, readinessForIssue, type PrObservation } from '../pr/pr-observation.js';
import { z } from 'zod';
import { publicationOwner, pendingPublications } from '../publication/github-body.js';
import { observeTask, type TaskObservation } from './task-observation.js';
import { admissionRefusal } from './task-state.js';
import * as taskTemplate from './task-template.js';
import { evaluateAdvisory } from '../bootstrap/advisory.js';
import { supersedePublications } from '../publication/publication-state.js';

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
    next: `${assignment.owner} runs i247 task-reconcile --project <project> --role ${assignment.role} --session <assigned-thread> --issue ${facts.issue.number}`,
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
export function projectTaskStatus(input: Parameters<typeof readinessForIssue>[0], number: number, now = Date.now(), attachments = false) {
  const config = readinessForIssue(input, number);
  const observation = observeTask(config, number, attachments);
  supersedePublications(config, observation.metadata, undefined, observation.issue.body ?? '');
  const native = taskFieldsDriver(config).readIssue(config.repository, number);
  return { native: { parent: native.parent, type: native.issueType, priority: taskFieldsDriver(config).priority(native), blocking: native.blocking.nodes, subIssues: native.subIssues.nodes }, ...(attachments ? { images: observation.images } : {}), ...projectTaskFacts(config, observation, taskFieldsDriver(config).dependencies(native), now,
    number => z.object({ head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }), base: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }).optional() }).parse(github(`repos/${config.repository}/pulls/${number}`)), native.issueType) };
}

/** Shared projection for single-task and project-wide observations. */
export function projectTaskFacts(config: ReturnType<typeof readinessForIssue>, observation: TaskObservation, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, now: number,
  observePull: (number: number) => Pick<PrObservation['pull'], 'head' | 'base'> | null, nativeType?: TaskFieldsIssue['issueType']) {
  const parent = taskStatus({ ...observation, taskSections: config.taskSections });
  const metadata = observation.metadata;
  const publicationPr = metadata?.requests.findLast(r => r.publication)?.publication?.pr;
  const pull = publicationPr ? observePull(publicationPr) : null;
  const decisions = decisionRows(config, parent, metadata, pull);
  const { publication, screen } = publicationScreen(metadata, parent);
  const execution = taskExecution(metadata);
  const advisory = taskAdvisory(config, metadata, observation, dependencies, now, execution);
  const diagnostic = taskDiagnostic(config, observation, parent, advisory, nativeType);

  return { ...screen, ...(diagnostic && parent.nativeState === 'open' ? { reason: diagnostic, next: diagnostic } : {}), ...(pull ? { candidate: pull.head.sha, candidatePr: publicationPr } : {}), dependencies, execution, advisory, stalled: observation.issue.state === 'open' ? stalledSignal(metadata, config.stalled, now) : null,
    commands: (metadata?.requests ?? []).flatMap(receipt => {
      const command = receipt.command;
      if (!command) return [];
      const who = `${command.alias} ${command.verb} since ${command.startedAt.slice(11, 16)}`;
      return [{ requestId: receipt.id, ...commandStorage.storedCommand(metadata!, receipt), summary: command.finishedAt === null ? `in flight: ${who}` : `finished: ${who}; end ${command.finishedAt}; exit ${command.exit}` }];
    }),
    ...canonicalTaskState(metadata), decisions, publication,
    criteria: config.outcomes.map(({ id, meaning, source, requiredForDelivery }) => ({ id, meaning, source, requiredForDelivery, ...(config.workflow && source === 'result' ? { verdict: workflowResult(config, metadata, id, pull?.head.sha ?? '', pull?.base?.sha)?.verdict ?? 'unknown' } : {}) })) };
}

/** Compact view; the full source-rich projection stays in JSON and collapsed details. */
export function taskStatusMarkdown(status: ReturnType<typeof projectTaskStatus>): string {
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');
  const short = (value: string) => escape(value.length > 140 ? value.slice(0, 137) + '...' : value);
  const refs = [...new Set([...status.sourceRefs, ...(status.progress?.refs ?? [])])];
  const lines = [`# Issue #${status.issue} — ${status.phase}`, '',
    `**Next:** ${short(status.next)}`, `**Owner:** ${escape(status.owner)}; cycle: ${status.cycle ?? 'unknown'}.`,
    `**Advisory:** ${status.advisory.admission.state} (${status.advisory.admission.reason}); overdue: ${status.advisory.overdue.state} (${status.advisory.overdue.reason}); ${short(status.advisory.admission.next)}`,
    `**Depends:** ${status.dependencies.items.map(item => `#${item.number} ${item.satisfied ? '✅' : '❌'} ${item.state}`).join(' · ') || '—'}`,
    ...(status.stalled?.line ? [status.stalled.line] : []),
    ...(status.stalled?.reaction ? [escape(stalledReactionLine(status.stalled.reaction))] : []),
    ...status.commands.map(command => escape(command.summary)),
    `**Wait:** ${short(status.reason)}`, `**Trigger:** ${short(status.trigger)}`,
    ...(status.advisory.wait.detail ? [`**Owner wait:** ${short(status.advisory.wait.detail)}; **Next:** ${short(status.advisory.wait.next)}`] : []),
    `**Decisions:** ${status.decisions.map(d => `${d.scope}/${d.purpose}: ${d.decision ? d.decision.verdict === 'passed' ? `✅ passed${d.carriedFrom ? ` (carried from ${d.carriedFrom.slice(0, 7)})` : ''}` : d.decision.verdict === 'failed' ? '❌ failed' : '⛔ blocked' : '❔ unknown'}`).join('; ') || '❔ unknown'}`,
    ...status.decisions.flatMap(d => d.recheck ? [`Re-check ${d.purpose}: ${escape(d.recheck)}`] : []),
    `GitHub source: ${status.sourceTimestamp ?? 'unknown — no canonical progress'}. Owner reports are historical declarations, not current native T3/alarm facts.`, ''];
  lines.push('', `Sources: ${refs.map((ref, i) => `[${i + 1}](${ref})`).join(' ')}`, '',
    '<details><summary>Full details and timestamped historical owner reports</summary>', '',
    '```json', JSON.stringify(status, null, 2), '```', '</details>');
  return lines.join('\n');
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

function decisionRows(config: StatusConfig, parent: TaskParent, metadata: TaskMetadata, pull: TaskPull) {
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

function taskExecution(metadata: TaskMetadata) {
  return  metadata?.assignment?.active && metadata.execution?.assignmentId === metadata.assignment.id && metadata.execution.workCycle === metadata.assignment.workCycle ? metadata.execution : null;
}

function taskAdvisory(config: StatusConfig, metadata: TaskMetadata, observation: TaskObservation, dependencies: ReturnType<TaskFieldsDriver['dependencies']>, now: number, execution: ReturnType<typeof taskExecution>) {
  const advisory = evaluateAdvisory({ reference: observation.issue.html_url, assignmentId: metadata?.assignment?.active ? metadata.assignment.id : null, owner: metadata?.assignment?.active ? metadata.assignment.owner : null,
    execution, progressLimitMs: config.progressLimitMs ?? null, dependencies, active: null }, now);
  // Native dependency admission is known independently of runtime resource/capacity advice.
  if (dependencies.complete && dependencies.items.every(item => item.satisfied)) advisory.admission = { state: 'yes', reason: 'native_dependencies_closed', references: dependencies.items.map(item => item.reference), next: 'Native dependencies satisfied; verify ownership, resource conflicts and runtime capacity before assignment' };
  return advisory;
}

function taskDiagnostic(config: StatusConfig, observation: TaskObservation, parent: TaskParent, advisory: ReturnType<typeof taskAdvisory>, nativeType?: TaskFieldsIssue['issueType']) {
  let diagnostic: string | null = null;
  // Existing canonical assignments retain their historical requirements contract.
  if (!observation.records.some(item => item.record.kind === 'assignment')) {
    try {
      const source = unmanagedIssueText(observation.issue.body ?? '').trim();
      const locale = taskHeadings(config);
      taskTemplate.taskText(source.trim(), locale, undefined, source.trim().split('\n').at(-1)!.includes('make quick') ? 'quick' : 'full');
    } catch (error) {
      diagnostic = `not a factory task: ${(error as Error).message}; coordinator: task-edit to the template or relabel`;
    }
  }
  if (nativeType === null) diagnostic = 'not a factory task: native issue type missing; coordinator: migrate metadata or task-edit --type';
  const refusal = admissionRefusal(parent.labels, config.policy);
  if (diagnostic) advisory.admission = { state: 'no', reason: 'invalid_factory_task', references: [observation.issue.html_url], next: diagnostic };
  else if (refusal) {
    diagnostic = refusal.startsWith('backlog') ? 'backlog — supervisor moves to ready with task-edit --state auto' : refusal.startsWith('ready') ? 'triage: label ready or backlog; coordinator verifies admission' : refusal;
    advisory.admission = { state: 'no', reason: 'state_label_blocks_assignment', references: [observation.issue.html_url], next: diagnostic };
  }

  return diagnostic;
}

function canonicalTaskState(metadata: TaskMetadata) {
  return {
    delivery: metadata?.delivery, executionHistory: metadata?.executionHistory ?? [], bodyVersion: metadata?.version ?? 0, assignment: metadata?.assignment ?? null, assignmentHistory: metadata?.assignmentHistory ?? [], decisionAssignments: metadata?.decisionAssignments ?? []
  };
}
