import type { projectTaskStatus } from '../task/status.js';
import { observedWorkflowStage, workflowStages } from '../config/workflow.js';
import { bodyFacts } from './body-facts.js';
import { publicationFacts, publicationSummary, pullDisposition } from './publication-facts.js';
import { createHash } from 'node:crypto';
import { ciNext, ciSnapshot } from '../ci/ci.js';
import { prIntegration } from './integration.js';
import type { PrObservation, ReadinessConfig } from './observation.js';
import { outcomeRow } from './outcome-row.js';
import { unmanagedPrSections } from './readiness-markdown.js';
import { prStateLabel } from './state-label.js';

type WorkflowStatus = ReturnType<typeof projectTaskStatus>;

/** Stable configured outcomes remain present; native facts do not imply overall acceptance. */
export function prStatus(config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null, workflow?: WorkflowStatus) {
  const metadata = facts.metadata;
  const { report, superseded, pending } = publicationFacts(facts);
  const canonical = matchingWorkflow(workflow, facts.pull.number);
  const rows = readinessRows(config, facts, verifiedCi, canonical);
  const refusal = canonical ? undefined : publicationRefusal(facts, pending);
  const blockers = readinessBlockers(config, facts, rows, verifiedCi, canonical || refusal ? undefined : pending);
  if (refusal) blockers.unshift(refusal.blocker);
  const first = blockers[0];
  const ownership = readinessOwner(metadata);
  const recommendation = readinessRecommendation(first);
  return { version: 1, kind: 'pr-readiness', repository: config.repository, pr: facts.pull.number,
    body: bodyFacts(config, facts, rows), strategy: config.delivery.freshness, scope: config.scopeLabel, bodyHash: createHash('sha256').update(facts.pull.body ?? '').digest('hex'), url: facts.pull.html_url, head: facts.pull.head.sha, cycle: canonical?.workflowAssignment?.run ?? ownership.cycle,
    disposition: pullDisposition(facts.pull),
    stage: observedWorkflowStage(config.workflow, row => rows.find(mark => mark.id === row.id)!.verdict === 'passed', facts.pull.merged),
    owner: canonical?.owner ?? ownership.owner,
    wait: recommendation.wait,
    next: recommendation.next,
    workerDeclaration: report ? { reason: report.reason, next: report.next } : null,
    publication: publicationSummary(pending, superseded, refusal !== undefined),
    publicationRefusal: refusal?.message,
    readiness: recommendation.readiness,
    finalChecks: finalChecks(rows, facts, Boolean(canonical)),
    stateLabel: canonical ? undefined : prStateLabel(config, facts, rows), rows, blockers };
}

function matchingWorkflow(task: WorkflowStatus | undefined, pr: number) {
  return task?.workflowAssignment && task.candidatePr === pr ? task : undefined;
}

function readinessRows(config: ReadinessConfig, facts: PrObservation, ci: ReturnType<typeof ciSnapshot> | null | undefined, task?: WorkflowStatus) {
  const rows = config.outcomes.map(row => outcomeRow(row, config, facts, ci));
  if (!task) return rows;
  const current = matchesWorkflowRevision(task, facts.pull);
  return rows.map(row => workflowRow(row, task, current, facts.pull.html_url));
}

function matchesWorkflowRevision(task: WorkflowStatus, pull: PrObservation['pull']) {
  const candidate = task.workflowCandidate?.pull;
  return Boolean(candidate && task.requirementsCurrent && task.candidate === pull.head.sha
    && candidate.head.sha === pull.head.sha && candidate.base?.sha === pull.base?.sha
    && candidate.base?.ref === pull.base?.ref);
}

function workflowEvidence(task: WorkflowStatus, row: ReturnType<typeof outcomeRow>, current: boolean, prUrl: string) {
  if (current && row.source === 'result' && task.criteria.some(criterion => criterion.id === row.id && criterion.verdict === 'passed')) {
    return { verdict: 'passed' as const, reason: 'Registered workflow candidate', refs: [prUrl], owner: task.owner };
  }
  const decision = current ? task.decisions.find(value => value.scope === row.id) : undefined;
  return { verdict: decision?.decision?.verdict ?? 'unknown' as const, reason: decision?.decision?.reason ?? 'Current workflow evidence is missing or unverified',
    refs: decision?.decision?.evidence ?? [], owner: row.owner, recheck: decision?.recheck };
}

function workflowRow(row: ReturnType<typeof outcomeRow>, task: WorkflowStatus, current: boolean, prUrl: string): ReturnType<typeof outcomeRow> {
  if (row.source === 'ci') return row;
  const { verdict, reason, refs, owner, recheck } = workflowEvidence(task, row, current, prUrl);
  const icon = { passed: '✅ passed', failed: '❌ failed', blocked: '⛔ blocked', unknown: '❔ unknown' };
  return { ...row, verdict, status: `${icon[verdict]} — ${reason}`, owner, refs,
    cycle: task.workflowAssignment!.run, next: verdict === 'passed' ? 'No action for this scoped criterion' : recheck ?? row.next };
}

function finalChecks(rows: ReturnType<typeof readinessRows>, facts: PrObservation, canonical: boolean) {
  return rows.map(row => ({ source: row.source, refs: row.refs, passed: row.verdict === 'passed'
    && (canonical || row.source === 'ci' || facts.metadata!.decisions.some(decision => decision.sha === facts.pull.head.sha && decision.scope.includes(row.id))) }));
}

function publicationRefusal(facts: PrObservation, pending: ReturnType<typeof publicationFacts>['pending']) {
  if (facts.pull.state !== 'open' || facts.pull.merged) return;
  const unmanaged = unmanagedPrSections(facts.pull.body ?? '');
  if (!unmanaged) return;
  const retry = pending ? `rerun the original command unchanged from the publisher’s assigned session (requestId=${pending.id})` : 'retry from the authorized publisher’s session';
  return { message: unmanaged.message, blocker: {
    criterion: 'Publication blocked by unsupported PR headings',
    owner: pending?.command?.alias ?? 'Authorized publisher',
    next: `Correct the PR headings, then ${retry}.`,
  } };
}

function scopedBlockers(rows: { id: string; status: string; owner: string; next: string; requiredForDelivery: boolean; verdict: string }[]) {
  return rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed')
    .map(row => ({ criterion: `${row.id}: ${row.status}`, owner: row.owner, next: row.next }));
}

function readinessBlockers(config: ReadinessConfig, facts: PrObservation, rows: Parameters<typeof scopedBlockers>[0], verifiedCi: ReturnType<typeof ciSnapshot> | null | undefined, pending: ReturnType<typeof publicationFacts>['pending']) {
  const ordered = config.workflow ? workflowStages(config.workflow).flatMap(stage => stage.criteria.map(criterion => rows.find(row => row.id === criterion.id)!)) : rows;
  const blockers = scopedBlockers([...new Map([...ordered, ...rows].map(row => [row.id, row])).values()]);
  if (!config.workflow) appendCiBlockers(config, facts, verifiedCi, blockers);
  if (pending) blockers.unshift({ criterion: 'Publication pending', owner: config.bodyWriter, next: `Retry operation ${pending.id} with the same request` });
  appendIntegrationBlockers(config, facts, blockers);
  return blockers;
}

function appendCiBlockers(config: ReadinessConfig, facts: PrObservation, verifiedCi: ReturnType<typeof ciSnapshot> | null | undefined, blockers: ReturnType<typeof scopedBlockers>) {
  if (!verifiedCi) {
    return;
  }

  const ci = ciNext(verifiedCi, facts.pull.head.ref ?? '', String(facts.pull.number), config.invocationConfigPath);
  if (ci.state !== 'verified-green') blockers.unshift({ criterion: `Current-SHA native CI: ${ci.state}`, owner: 'GitHub Actions / authorized CI operator', next: ci.command ?? ci.next });

}

function appendIntegrationBlockers(config: ReadinessConfig, facts: PrObservation, blockers: ReturnType<typeof scopedBlockers>) {
  const metadata = facts.metadata;
  const integration = prIntegration(facts.pull, facts.behind, metadata?.assignment?.owner, config.delivery.freshness);
  if (!facts.pull.merged && facts.pull.state === 'open' && facts.behind === null && config.delivery.freshness === 'head-contains-base' && !integration) {
    blockers.unshift({ criterion: 'Base ancestry unknown', owner: 'Implementer',
      next: 'Merge the PR base branch, rerun CI, task-impl' });
  }
  if (!facts.pull.merged && facts.pull.state === 'open' && integration) blockers.unshift(integration);

}

function readinessOwner(metadata: PrObservation['metadata']) {
  return { cycle: metadata?.assignment?.workCycle ?? 'unknown',
    owner: metadata?.assignment?.active ? metadata.assignment.owner : 'Unknown — no current canonical owner' };
}

function readinessRecommendation(first: ReturnType<typeof scopedBlockers>[number] | undefined) {
  return { wait: first ? `${first.criterion} — ${first.owner}` : 'No scoped evidence blockers; publication requires verification.', next: first ? first.next : 'Verify publication and obtain any separate product decision before merge.', readiness: first ? '⏳ incomplete — scoped checks require action; product decision is separate' : '✅ scoped checks complete — product decision and merge permission are separate' };
}
