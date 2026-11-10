import { createHash } from 'node:crypto';
import { issueRequirements, observeTask, type TaskObservation } from './task-observation.js';
import type { ReadinessConfig } from './pr-observation.js';

/** Project canonical ownership and worker declarations; never infer acceptance or running from labels. */
export function taskStatus(facts: TaskObservation) {
  const assignments = facts.records.filter(item => item.record.kind === 'assignment');
  if (assignments.length > 1) throw new Error('Multiple assignments require explicit reconciliation; ownership unknown');
  const assigned = assignments[0];
  const assignment = assigned?.record;
  const baseline = { version: 1, kind: 'task-status', issue: facts.issue.number, url: facts.issue.html_url,
    labels: facts.issue.labels.map(l => l.name), phase: '❔ unknown — execution unverified', owner: 'Unassigned', cycle: null as number | null,
    thread: '❔ unknown — no binding receipt', reason: 'No canonical assignment; labels and header prose do not prove execution.',
    next: 'Coordinator verifies admission and existing parent scope before assigning; do not duplicate an existing assignment.',
    trigger: 'Canonical assignment with reconciled requirements and actual worker receipt',
    sourceTimestamp: null as string | null, sourceRefs: [facts.issue.html_url],
    requirements: 'Unknown — no assigned snapshot', progress: null as null | { revision: string; timestamp: string; refs: string[] },
    slices: [] as Extract<TaskObservation['records'][number]['record'], { kind: 'worker-progress' }>['slices'] };
  if (!assigned || assignment?.kind !== 'assignment') return baseline;
  if (assignment.issue !== facts.issue.html_url) throw new Error('Assignment names a different canonical issue');
  const related = facts.records.filter(item => 'assignmentRequestId' in item.record
    && item.record.assignmentRequestId === assignment.requestId && item.record.owner === assignment.owner
    && item.record.workCycle === assignment.workCycle && item.id > assigned.id);
  const reconciled = related.findLast(item => item.record.kind === 'requirements-reconcile');
  const expected = reconciled?.record.kind === 'requirements-reconcile' ? reconciled.record.requirements : assignment.requirements;
  const observed = createHash('sha256').update(issueRequirements(facts.issue.body ?? '')).digest('hex');
  const binding = related.findLast(item => item.record.kind === 'binding-receipt');
  const reported = related.findLast(item => item.record.kind === 'worker-progress');
  const requirementSource = reconciled ?? assigned;
  const common = { ...baseline, owner: assignment.owner, cycle: assignment.workCycle,
    thread: binding?.record.kind === 'binding-receipt' ? binding.record.link : baseline.thread,
    sourceTimestamp: requirementSource.timestamp,
    sourceRefs: [facts.issue.html_url, assigned.url, requirementSource.url, ...(binding ? [binding.url] : [])] };
  if (observed !== expected.hash) return { ...common, phase: '⛔ blocked — requirements changed',
    reason: `MAIN requirements hash ${observed} differs from assigned/reconciled ${expected.hash}.`,
    next: `${assignment.owner} reconciles current MAIN snapshot/hash preserving history before implementation or acceptance.`,
    trigger: 'New matching owner/cycle requirements-reconcile record', requirements: 'Changed — reconciliation required' };
  if (reported?.record.kind !== 'worker-progress') return { ...common, phase: '⏳ pending — assigned; execution unverified',
    reason: 'Assignment exists; no current owner/cycle progress record proves execution started.',
    next: `${assignment.owner} publishes own actual progress/stop/next trigger; coordinator does not invent running state.`,
    trigger: 'Worker-authored progress record for this assignment/cycle', requirements: 'Matched — current MAIN snapshot' };
  return { ...common, phase: '⏳ pending — reported work; independent verification required', requirements: 'Matched — current MAIN snapshot',
    reason: reported.record.reason, next: reported.record.next, trigger: reported.record.trigger,
    sourceTimestamp: reported.timestamp, sourceRefs: [...common.sourceRefs, reported.url],
    progress: { revision: reported.record.revision, timestamp: reported.timestamp, refs: reported.record.evidence }, slices: reported.record.slices };
}

/** Bounded configured child reads show assignment uncertainty and concrete parent-scoped blockers. */
export function projectTaskStatus(config: ReadinessConfig, number: number) {
  const parent = taskStatus(observeTask(config, number));
  const children = config.pilot?.rootIssue === number ? config.pilot.children.map(child => {
    const state = taskStatus(observeTask(config, child));
    const scoped = parent.slices.find(slice => slice.issue === child);
    return { ...state, parentOwner: parent.owner, parentScopedProgress: scoped ?? null,
      ...(scoped ? { reason: `${state.reason} Parent owner reports ${scoped.phase}: ${scoped.reason}`,
        next: `${parent.owner} (existing parent scope): ${scoped.next}`, trigger: scoped.trigger,
        sourceTimestamp: parent.sourceTimestamp, sourceRefs: [...state.sourceRefs, ...parent.sourceRefs] } : {}) };
  }) : [];
  return { ...parent, children };
}

export function taskStatusMarkdown(status: ReturnType<typeof projectTaskStatus>): string {
  // Values are serialized as readable quoted text so source prose cannot inject table structure.
  const text = (value: unknown) => JSON.stringify(value).replaceAll('|', '&#124;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const lines = [`# Issue #${status.issue} — ${status.phase}`, '',
    `Owner: ${text(status.owner)}; cycle: ${text(status.cycle)}; T3: ${text(status.thread)}`, '',
    `Wait reason: ${text(status.reason)}`, `Next permitted action: ${text(status.next)}`, `Trigger: ${text(status.trigger)}`,
    `Source timestamp: ${status.sourceTimestamp ?? 'unknown — no canonical progress'}`, `Sources: ${status.sourceRefs.join(' ')}`, '',
    '| Child | Assignment / owner | Concrete wait reason | Next permitted action / trigger | Source timestamp / references |',
    '| --- | --- | --- | --- | --- |'];
  for (const child of status.children) lines.push(`| #${child.issue} | ${text(child.phase)}; ${text(child.owner)}; parent scope ${text(child.parentOwner)} | ${text(child.reason)} | ${text(child.next)}; trigger ${text(child.trigger)} | ${child.sourceTimestamp ?? 'unknown'}; ${child.sourceRefs.join(' ')} |`);
  return lines.join('\n');
}
