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
  const canonical = workflow?.workflowAssignment && workflow.candidatePr === facts.pull.number ? workflow : undefined;
  const rows = config.outcomes.map(row => {
    const observed = outcomeRow(row, config, facts, verifiedCi);
    return canonical ? workflowRow(observed, facts, canonical) : observed;
  });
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
    finalChecks: rows.map(row => ({ source: row.source, refs: row.refs, passed: row.verdict === 'passed' && (Boolean(canonical) || row.source === 'ci' || metadata!.decisions.some(decision => decision.sha === facts.pull.head.sha && decision.scope.includes(row.id))) })),
    stateLabel: canonical ? undefined : prStateLabel(config, facts, rows), rows, blockers };
}

function workflowRow(row: ReturnType<typeof outcomeRow>, facts: PrObservation, task: WorkflowStatus): ReturnType<typeof outcomeRow> {
  if (row.source === 'ci') return row;
  const candidate = task.workflowCandidate?.pull;
  const current = candidate && task.requirementsCurrent && task.candidate === facts.pull.head.sha
    && candidate.head.sha === facts.pull.head.sha && candidate.base?.sha === facts.pull.base?.sha
    && candidate.base?.ref === facts.pull.base?.ref;
  const decision = current ? task.decisions.find(value => value.scope === row.id) : undefined;
  const result = current && row.source === 'result' && task.criteria.some(value => value.id === row.id && value.verdict === 'passed');
  const verdict = result ? 'passed' : decision?.decision?.verdict ?? 'unknown';
  const label = result ? 'Registered workflow candidate' : decision?.decision?.reason ?? 'Current workflow evidence is missing or unverified';
  const icon = { passed: '✅ passed', failed: '❌ failed', blocked: '⛔ blocked', unknown: '❔ unknown' };
  return { ...row, verdict, status: `${icon[verdict]} — ${label}`, owner: result ? task.owner : row.owner,
    refs: result ? [facts.pull.html_url] : decision?.decision?.evidence ?? [],
    cycle: task.workflowAssignment!.run, next: verdict === 'passed' ? 'No action for this scoped criterion' : decision?.recheck ?? row.next };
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
