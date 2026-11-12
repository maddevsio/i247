import { createHash } from 'node:crypto';
import { ciNext, ciSnapshot } from './ci.js';
import { prIntegration } from './pr-integration.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';
import { outcomeRow } from './pr-outcome-row.js';
import { prStateLabel } from './pr-state-label.js';

/** Stable configured outcomes remain present; native facts do not imply overall acceptance. */
export function prStatus(config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {
  const metadata = facts.metadata;
  const { report, superseded, pending } = publicationFacts(facts);
  const rows = config.outcomes.map(row => outcomeRow(row, config, facts, verifiedCi));
  const blockers = readinessBlockers(config, facts, rows, verifiedCi, pending);
  const first = blockers[0];
  const ownership = readinessOwner(metadata);
  const recommendation = readinessRecommendation(first);
  return { version: 1, kind: 'pr-readiness', repository: config.repository, pr: facts.pull.number,
    scope: config.scopeLabel, bodyHash: createHash('sha256').update(facts.pull.body ?? '').digest('hex'), url: facts.pull.html_url, head: facts.pull.head.sha, cycle: ownership.cycle,
    disposition: pullDisposition(facts.pull),
    owner: ownership.owner,
    wait: recommendation.wait,
    next: recommendation.next,
    workerDeclaration: report ? { reason: report.reason, next: report.next } : null,
    publication: publicationSummary(pending, superseded),
    readiness: recommendation.readiness,
    stateLabel: prStateLabel(config, facts, rows), rows, blockers };
}

function scopedBlockers(rows: { id: string; status: string; owner: string; next: string; requiredForDelivery: boolean; verdict: string }[]) {
  return rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed')
    .map(row => ({ criterion: `${row.id}: ${row.status}`, owner: row.owner, next: row.next }));
}

function publicationFacts(facts: PrObservation) {
  const metadata = facts.metadata;
  const report = metadata?.assignment?.active && metadata.progress?.sha === facts.pull.head.sha ? metadata.progress : null;
  const superseded = metadata?.requests.filter(r => r.publication?.pr === facts.pull.number && (r.publication.status === 'superseded' || r.publication.status === 'pending' && (r.publication.sha !== facts.pull.head.sha || facts.pull.state === 'closed' || facts.pull.merged))) ?? [];
  const pending = metadata?.requests.find(r => r.publication?.pr === facts.pull.number && r.publication.sha === facts.pull.head.sha && r.publication.workCycle === metadata?.assignment?.workCycle && r.publication.status === 'pending' && facts.pull.state === 'open' && !facts.pull.merged);
  return { report, superseded, pending };
}

function readinessBlockers(config: ReadinessConfig, facts: PrObservation, rows: Parameters<typeof scopedBlockers>[0], verifiedCi: ReturnType<typeof ciSnapshot> | null | undefined, pending: ReturnType<typeof publicationFacts>['pending']) {
  const blockers = scopedBlockers(rows);
  appendCiBlockers(facts, verifiedCi, blockers);
  if (pending) blockers.unshift({ criterion: 'Publication pending', owner: config.bodyWriter, next: `Retry operation ${pending.id} with the same request` });
  appendIntegrationBlockers(facts, blockers);
  return blockers;
}

function appendCiBlockers(facts: PrObservation, verifiedCi: ReturnType<typeof ciSnapshot> | null | undefined, blockers: ReturnType<typeof scopedBlockers>) {
  if (verifiedCi) {
    const ci = ciNext(verifiedCi, facts.pull.head.ref ?? '', String(facts.pull.number));
    if (ci.state !== 'verified-green') blockers.unshift({ criterion: `Current-SHA native CI: ${ci.state}`, owner: 'GitHub Actions / authorized CI operator', next: ci.command ?? ci.next });
  }

}

function appendIntegrationBlockers(facts: PrObservation, blockers: ReturnType<typeof scopedBlockers>) {
  const metadata = facts.metadata;
  const integration = prIntegration(facts.pull, facts.behind, metadata?.assignment?.owner);
  if (!facts.pull.merged && facts.pull.state === 'open' && facts.behind === null && !integration) {
    blockers.unshift({ criterion: 'Base ancestry unknown', owner: 'Implementer',
      next: 'Merge the PR base branch, rerun CI, task-result' });
  }
  if (!facts.pull.merged && facts.pull.state === 'open' && integration) blockers.unshift(integration);

}

function pullDisposition(pull: PrObservation['pull']) {
  return pull.merged ? `Merged PR scope at ${pull.merge_commit_sha ?? 'unknown merge SHA'}; merge does not grant issue acceptance` : pull.state === 'closed' ? 'Closed without merge' : pull.draft ? 'Draft — slice rework/verification pending' : 'Open — PR scope';
}

function publicationSummary(pending: ReturnType<typeof publicationFacts>['pending'], superseded: ReturnType<typeof publicationFacts>['superseded']) {
  return [...(pending ? [`⏳ pending — operation ${pending.id}; retry the same command/request`] : []), ...(superseded.length ? [`superseded — ${superseded.map(r => r.id).join(', ')}; never retry`] : [])].join('; ') || 'No pending publication observed';
}

function readinessOwner(metadata: PrObservation['metadata']) {
  return { cycle: metadata?.assignment?.workCycle ?? 'unknown',
    owner: metadata?.assignment?.active ? metadata.assignment.owner : 'Unknown — no current canonical owner' };
}

function readinessRecommendation(first: ReturnType<typeof scopedBlockers>[number] | undefined) {
  return { wait: first ? `${first.criterion} — ${first.owner}` : 'No scoped evidence blockers; publication requires verification.', next: first ? first.next : 'Verify publication and obtain any separate product decision before merge.', readiness: first ? '⏳ incomplete — scoped checks require action; product decision is separate' : '✅ scoped checks complete — product decision and merge permission are separate' };
}
