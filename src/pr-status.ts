import { prIntegration } from './pr-integration.js';
import { prStateLabel, writePrStateLabel } from './pr-state-label.js';
import { withIssueWriter } from './issue-writer.js';
import type { Actor } from './authorization.js';
import { decisionCarryover } from './decision-carryover.js';
import { resolvedDecision, decisionsFor } from './decisions.js';
import { createHash } from 'node:crypto';
import { ciActionableBrief } from './ci-brief.js';
import { ciNext, ciSnapshot } from './ci.js';
import { managedSection } from './markdown-source.js';
import { refusePendingPublication, currentResult } from './github-body.js';
import type { ReadinessConfig, PrObservation } from './pr-observation.js';
import { github, observePull, observePr, verifyBodyWriter } from './pr-observation.js';
import { admitPublicationWriter, retirePublications, supersedePublications } from './publication-state.js';

export const readbackFacts = Symbol('readback');
const start = '<!-- project-24-7:readiness:start -->';
const end = '<!-- project-24-7:readiness:end -->';
const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');

function nativeResult(source: string, config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {
  const head = facts.pull.head.sha;
  if (source === 'ci') {
    if (verifiedCi) {
      const verdict = verifiedCi.status === 'success' ? 'passed' : verifiedCi.status === 'pending' ? 'pending'
        : verifiedCi.status === 'failure' ? 'failed' : verifiedCi.status === 'cancelled' ? 'blocked' : 'unknown';
      const icons = { passed: '✅ passed', pending: '⏳ pending', failed: '❌ failed', blocked: '⛔ blocked', unknown: '❔ unknown' };
      return { verdict, status: `${icons[verdict]} — native CI, configured workflow: ${verifiedCi.status}`, owner: 'GitHub Actions',
        refs: verifiedCi.run ? [verifiedCi.run.html_url, ...[...verifiedCi.jobs].sort((a, b) => a.id - b.id).map(job => job.html_url)] : [] };
    }
    const checks = config.requiredChecks.map(name => facts.checks.filter(c => c.name === name && c.head_sha === head && c.app.slug === 'github-actions').sort((a, b) => b.id - a.id)[0]);
    if (checks.some(c => c === undefined)) return { verdict: 'unknown' as const, status: '❔ unknown — required CI missing', owner: 'GitHub Actions', refs: [] as string[] };
    const known = checks.filter(c => c !== undefined);
    const refs = known.map(c => c.html_url);
    if (known.some(c => c.status !== 'completed')) return { verdict: 'pending' as const, status: '⏳ pending — CI running', owner: 'GitHub Actions', refs };
    if (known.some(c => c.conclusion !== 'success')) return { verdict: 'failed' as const, status: '❌ failed — CI did not pass', owner: 'GitHub Actions', refs };
    return { verdict: 'passed' as const, status: '✅ passed — native CI at this SHA', owner: 'GitHub Actions', refs };
  }
  if (source === 'review') {
    const latest = new Map<string, PrObservation['reviews'][number]>();
    for (const review of facts.reviews) {
      if (review.commit_id === head && review.user.login !== facts.pull.user.login && review.state !== 'COMMENTED') {
        const previous = latest.get(review.user.login);
        if (!previous || review.id > previous.id) latest.set(review.user.login, review);
      }
    }
    const reviews = [...latest.values()];
    if (reviews.length === 0) return { verdict: 'unknown' as const, status: '❔ unknown — independent review missing', owner: 'Independent reviewer', refs: [] as string[] };
    const refs = reviews.map(r => r.html_url);
    const owner = reviews.map(r => r.user.login).join(', ');
    if (reviews.some(r => r.state === 'CHANGES_REQUESTED')) return { verdict: 'blocked' as const, status: '⛔ blocked — reviewer requests changes', owner, refs };
    return { verdict: 'pending' as const, status: '⏳ pending — cycle freshness unverified', owner, refs };
  }
  return { verdict: 'unknown' as const, status: '❔ unknown — independent decision required', owner: 'Assigned evidence owner', refs: [] as string[] };
}

/** One command carries its verified candidate and canonical write readbacks between publications. */
export type PublicationObservations = {
  ci: Map<string, ReturnType<typeof ciSnapshot>>;
  briefs: Map<string, ReturnType<typeof ciActionableBrief>>;
  candidate?: PrObservation;
  writerVerified?: boolean;
  issue?: { number: number; body: string; html_url: string };
};

/** Stable configured outcomes remain present; native facts do not imply overall acceptance. */
export function prStatus(config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {
  const metadata = facts.metadata;
  const report = metadata?.assignment?.active && metadata.progress?.sha === facts.pull.head.sha ? metadata.progress : null;
  const superseded = metadata?.requests.filter(r => r.publication?.pr === facts.pull.number && (r.publication.status === 'superseded' || r.publication.status === 'pending' && (r.publication.sha !== facts.pull.head.sha || facts.pull.state === 'closed' || facts.pull.merged))) ?? [];
  const pending = metadata?.requests.find(r => r.publication?.pr === facts.pull.number && r.publication.sha === facts.pull.head.sha && r.publication.workCycle === metadata?.assignment?.workCycle && r.publication.status === 'pending' && facts.pull.state === 'open' && !facts.pull.merged);
  const rows = config.outcomes.map(row => {
      const native = nativeResult(row.source, config, facts, verifiedCi);
      const purpose = Object.keys(decisionsFor(config)).find(p => decisionsFor(config)[p].criterion === row.id) ?? (row.source === 'review' ? 'review' : 'acceptance');
      const resolved = row.source === 'ci' || row.source === 'result' ? null : resolvedDecision(config, metadata, purpose, row.id, facts.pull.head.sha, facts.pull.base?.sha);
      const decision = resolved?.decision;
      if ((row.source === 'review' || row.source === 'decision') && config.decisions && config.decisions[purpose] && !decision && native.verdict !== 'blocked') {
        native.verdict = 'unknown'; native.status = '❔ unknown — configured independent decisions missing';
      }
      const resultSha = metadata?.progress?.sha;
      const carriedResult = row.source === 'result' && resultSha && facts.pull.base && decisionCarryover({ approved: resultSha, head: facts.pull.head.sha, base: facts.pull.base.sha, root: config.root }).carry;
      const outcome = row.source === 'result' ? currentResult(metadata, row.id, carriedResult ? resultSha : facts.pull.head.sha) : null;
      const icons = { passed: '✅ passed', failed: '❌ failed', pending: '⏳ pending', blocked: '⛔ blocked', unknown: '❔ unknown' };
      const result = outcome ? { verdict: outcome.verdict, status: `${icons[outcome.verdict]} — worker result: ${outcome.summary}`, owner: `${metadata!.progress!.role} / ${metadata!.assignment!.owner}`, refs: outcome.evidence } : decision && native.verdict !== 'blocked' ? { verdict: decision.verdict, status: `${decision.verdict === 'passed' ? '✅ passed' : decision.verdict === 'failed' ? '❌ failed' : '⛔ blocked'} — ${decision.reason}${resolved!.carriedFrom ? `; ${purpose} ✅ (carried from ${resolved!.carriedFrom.slice(0, 7)})` : ''}`,
        owner: `${decision.role} / ${decision.sessionId}`, refs: [metadata!.issue, ...decision.evidence] } : native;
      return { id: row.id, meaning: row.meaning, requiredForDelivery: row.requiredForDelivery || Object.values(config.decisions ?? {}).some(p => p.criterion === row.id), sourceRefs: [metadata?.issue ?? `https://github.com/${config.repository}/issues/${config.issue}`], ...result, sha: facts.pull.head.sha, cycle: metadata?.assignment?.workCycle ?? 'unknown', next: result.verdict === 'passed' ? 'No action for this scoped criterion' : resolved?.recheck ?? row.next };
  });
  const blockers = scopedBlockers(rows);
  if (verifiedCi) {
    const ci = ciNext(verifiedCi, facts.pull.head.ref ?? '', String(facts.pull.number));
    if (ci.state !== 'verified-green') blockers.unshift({ criterion: `Current-SHA native CI: ${ci.state}`, owner: 'GitHub Actions / authorized CI operator', next: ci.command ?? ci.next });
  }
  if (pending) blockers.unshift({ criterion: 'Publication pending', owner: config.bodyWriter, next: `Retry operation ${pending.id} with the same request` });
  const integration = prIntegration(facts.pull, facts.behind, metadata?.assignment?.owner);
  if (!facts.pull.merged && facts.pull.state === 'open' && facts.behind === null && !integration) {
    const base = facts.pull.base?.ref ?? 'main';
    blockers.unshift({ criterion: 'Base ancestry unknown', owner: 'Implementer',
      next: `Merge origin/${base}, rerun CI, task-result` });
  }
  if (!facts.pull.merged && facts.pull.state === 'open' && integration) blockers.unshift(integration);
  const first = blockers[0];
  return { version: 1, kind: 'pr-readiness', repository: config.repository, pr: facts.pull.number,
    scope: config.scopeLabel, bodyHash: createHash('sha256').update(facts.pull.body ?? '').digest('hex'), url: facts.pull.html_url, head: facts.pull.head.sha, cycle: metadata?.assignment?.workCycle ?? 'unknown',
    disposition: facts.pull.merged ? `Merged PR scope at ${facts.pull.merge_commit_sha ?? 'unknown merge SHA'}; merge does not grant issue acceptance` : facts.pull.state === 'closed' ? 'Closed without merge' : facts.pull.draft ? 'Draft — slice rework/verification pending' : 'Open — PR scope',
    owner: metadata?.assignment?.active ? metadata.assignment.owner : 'Unknown — no current canonical owner',
    wait: first ? `${first.criterion} — ${first.owner}` : 'No scoped evidence blockers; publication requires verification.',
    next: first ? first.next : 'Verify publication and obtain any separate product decision before merge.',
    workerDeclaration: report ? { reason: report.reason, next: report.next } : null,
    publication: [...(pending ? [`⏳ pending — operation ${pending.id}; retry the same command/request`] : []), ...(superseded.length ? [`superseded — ${superseded.map(r => r.id).join(', ')}; never retry`] : [])].join('; ') || 'No pending publication observed',
    readiness: first ? '⏳ incomplete — scoped checks require action; product decision is separate' : '✅ scoped checks complete — product decision and merge permission are separate',
    stateLabel: prStateLabel(config, facts, rows), rows, blockers };
}

function scopedBlockers(rows: { id: string; status: string; owner: string; next: string; requiredForDelivery: boolean; verdict: string }[]) {
  return rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed')
    .map(row => ({ criterion: `${row.id}: ${row.status}`, owner: row.owner, next: row.next }));
}

export function readinessMarkdown(status: ReturnType<typeof prStatus>): string {
  const header = [start, '## Readiness', '', `**${status.disposition}.**`, `**Scope:** ${cell(status.scope)}`, `**Owner:** ${cell(status.owner)}`, `**Wait:** ${cell(status.wait)}`, `**Next:** ${cell(status.next)}`, `**Publication:** ${cell(status.publication)}`, ...(status.workerDeclaration ? [`**Worker declaration (historical):** ${cell(status.workerDeclaration.reason)}; next: ${cell(status.workerDeclaration.next)}`] : []), '', `**${status.readiness}.** Candidate: \`${status.head}\`; work cycle: ${status.cycle}.`, '',
    '| Criterion | Status | Evidence owner / SHA / cycle / references | Next action |', '| --- | --- | --- | --- |'];
  const rows = status.rows.map(row => `| ${cell(row.id)} — ${cell(row.meaning)}${row.requiredForDelivery ? '' : ' (optional criterion)'} | ${cell(row.status)} | ${cell(row.owner)}; SHA \`${row.sha}\`; cycle ${row.cycle}; ${row.refs.map(ref => `[evidence](${ref})`).join(', ') || `missing; expected source: ${row.sourceRefs.map(ref => `[source](${ref})`).join(', ')}`} | ${cell(row.next)} |`);
  return [...header, ...rows, end].join('\n');
}

/** Preserve every byte outside the single complete managed section. */
export function replaceReadiness(body: string, section: string): string {
  const starts = body.split(start).length - 1;
  const ends = body.split(end).length - 1;
  if (starts === 0 && ends === 0) return `${body}${body.endsWith('\n') ? '\n' : '\n\n'}${section}\n`;
  if (starts !== 1 || ends !== 1 || body.indexOf(end) < body.indexOf(start)) throw new Error('Malformed or duplicate readiness markers; repair explicitly before retry');
  return body.slice(0, body.indexOf(start)) + section + body.slice(body.indexOf(end) + end.length);
}

export function observeCi(config: ReadinessConfig, facts: PrObservation, completedJobs?: Parameters<typeof ciSnapshot>[2], observations?: PublicationObservations) {
  if (!config.outcomes.some(row => row.source === 'ci')) return null;
  const sha = facts.pull.head.sha;
  const snapshot = observations?.ci.get(sha) ?? ciSnapshot({ ciSource: config.ciSource }, { sha }, completedJobs);
  observations?.ci.set(sha, snapshot);
  return snapshot;
}

/** Compare candidate identity and body; GitHub recomputes integration facts asynchronously. */
function samePull(actual: PrObservation['pull'], expected: PrObservation['pull']) {
  const normalized = (pull: PrObservation['pull']) => ({
    number: pull.number, head: { sha: pull.head.sha, ref: pull.head.ref }, base: pull.base?.sha,
    state: pull.state, draft: pull.draft, merged: pull.merged,
    merge_commit_sha: pull.merged ? pull.merge_commit_sha : null, body: pull.body,
  });
  return JSON.stringify(normalized(actual)) === JSON.stringify(normalized(expected));
}

/** Explicit sole-writer publication: observe, guard, mutate once, then exact readback. */
export function publishReadiness(config: ReadinessConfig, number: number, expectedHead?: string, prose?: { text: string; expectedBodyHash: string }, actor?: Actor) {
  return withIssueWriter(config.repository, config.issue, () => {
    const result = publishWithJobs(config, number, new Map(), expectedHead, prose, undefined, actor);
    writePrStateLabel(config, number, result.stateLabel);
    return result;
  });
}

function publishWithJobs(config: ReadinessConfig, number: number, completedJobs: NonNullable<Parameters<typeof ciSnapshot>[2]>, expectedHead?: string, prose?: { text: string; expectedBodyHash: string }, observations?: PublicationObservations, actor?: Actor, observed?: PrObservation) {
  if (actor) admitPublicationWriter(config, actor);
  if (!observed) retirePublications(config, config.issue, true);
  if (!observed) verifyBodyWriter(config);
  const first = observed ?? observePr(config, number);
  if (expectedHead !== undefined && first.pull.head.sha !== expectedHead) throw new Error('Publication candidate SHA is stale');
  const firstCi = observeCi(config, first, completedJobs, observations);
  const status = prStatus(config, first, firstCi);
  const section = readinessMarkdown(status);
  const current = first.pull.body ?? '';
  let body: string;
  if (prose) {
    supersedePublications(config, first.metadata);
    refusePendingPublication(first.metadata);
    if (Buffer.byteLength(prose.text) > 32768 || prose.text.includes(start) || prose.text.includes(end)) throw new Error('Invalid guarded prose input');
    const desired = replaceReadiness(prose.text, section);
    if (createHash('sha256').update(current).digest('hex') !== prose.expectedBodyHash) {
      const existing = managedSection(current, start, end);
      const outside = existing ? current.slice(0, existing.start) + current.slice(existing.end) : current;
      if (outside !== replaceReadiness(prose.text, '')) throw new Error('Prose body hash changed; reconcile before explicit retry');
    }
    body = desired;
  } else body = replaceReadiness(current, section);
  if (body === current) return { changed: false, url: first.pull.html_url, head: first.pull.head.sha, stateLabel: status.stateLabel, [readbackFacts]: first };
  github(`repos/${config.repository}/pulls/${number}`, { body });
  const readback = { ...first, pull: observePull(config, number) };
  if (!samePull(readback.pull, { ...first.pull, body })) throw new Error('Publication readback mismatch; outcome uncertain, inspect before explicit retry');
  return { changed: true, url: first.pull.html_url, head: first.pull.head.sha, stateLabel: status.stateLabel, [readbackFacts]: readback };
}

/** Reconcile and publish first; delivery remains blocked if the incoming table was missing/stale. */
export function prCheck(config: ReadinessConfig, number: number, expectedHead?: string, observations?: PublicationObservations, actor?: Actor) {
  const completedJobs: NonNullable<Parameters<typeof ciSnapshot>[2]> = new Map();
  return withIssueWriter(config.repository, config.issue, () => {
    if (actor) admitPublicationWriter(config, actor);
    if (!observations?.candidate) retirePublications(config, config.issue, true);
    if (!observations?.writerVerified) verifyBodyWriter(config);
    if (observations) observations.writerVerified = true;
    const observed = observations?.candidate?.pull.number === number ? observations.candidate : observePr(config, number);
    const blockers: { criterion: string; owner: string; next: string }[] = [];
    if (expectedHead !== undefined && observed.pull.head.sha !== expectedHead) return { ready: false, complete: false, published: false, changed: false, criteriaReady: false, head: observed.pull.head.sha,
      blockers: [{ criterion: 'Expected candidate SHA is stale', owner: config.bodyWriter, next: 'Reconcile the authorized exact candidate; do not deliver this revision' }] };
    const beforeBody = observed.pull.body ?? '';
    let section;
    try { section = managedSection(beforeBody, start, end); }
    catch { return { ready: false, complete: false, published: false, changed: false, criteriaReady: false, head: observed.pull.head.sha,
      blockers: [{ criterion: 'Malformed managed table', owner: config.bodyWriter, next: 'Use guarded prose cleanup with the current body hash, then retry pr-check' }] }; }
    const initialCi = observeCi(config, observed, completedJobs, observations);
    const initial = prStatus(config, observed, initialCi);
    const priorCurrent = section !== null && beforeBody.slice(section.start, section.end) === readinessMarkdown(initial);
    const publication = publishWithJobs(config, number, completedJobs, observed.pull.head.sha, undefined, observations, undefined, observed);
    const after = publication[readbackFacts];
    if (observations) observations.candidate = after;
    const nativeCi = observeCi(config, after, completedJobs, observations);
    const ci = nativeCi ? ciNext(nativeCi, after.pull.head.ref ?? '', String(number)) : null;
    const current = prStatus(config, after, nativeCi);
    const afterBody = after.pull.body!;
    const finalSection = managedSection(afterBody, start, end);
    const tableCurrent = finalSection !== null && after.pull.head.sha === observed.pull.head.sha && afterBody.slice(finalSection.start, finalSection.end) === readinessMarkdown(current);
    blockers.push(...current.blockers);
    const criteriaReady = blockers.length === 0 && tableCurrent;
    if (!priorCurrent || publication.changed) blockers.push({ criterion: 'Incoming required table was missing/stale; truthful table now published', owner: config.bodyWriter, next: 'Retry pr-check against the same current candidate' });
    if (!tableCurrent) blockers.push({ criterion: 'Facts changed after publication', owner: config.bodyWriter, next: 'Reconcile once more on the current event' });
    const ciBrief = nativeCi ? observations?.briefs.get(current.head) ?? ciActionableBrief(nativeCi, ci!) : null;
    if (ciBrief) observations?.briefs.set(current.head, ciBrief);
    return { stateLabel: current.stateLabel, ciBrief, ready: blockers.length === 0, complete: blockers.length === 0, criteriaReady, published: tableCurrent, changed: publication.changed, head: current.head, nativeCi, ci, blockers, [readbackFacts]: after };
  });
}

/** Re-render after the canonical receipt changes, retaining the verified PR readback. */
export function confirmPrCheck(config: ReadinessConfig, number: number, checked: ReturnType<typeof prCheck>, metadata?: PrObservation['metadata']) {
  if (!checked[readbackFacts]) return checked;
  const facts = { ...checked[readbackFacts], metadata: metadata === undefined ? checked[readbackFacts].metadata : metadata };
  const current = prStatus(config, facts, checked.nativeCi);
  const body = replaceReadiness(facts.pull.body!, readinessMarkdown(current));
  if (body !== facts.pull.body) {
    github(`repos/${config.repository}/pulls/${number}`, { body });
    if (!samePull(observePull(config, number), { ...facts.pull, body })) throw new Error('Confirmed candidate changed');
  }
  const blockers = current.blockers;
  return { ...checked, stateLabel: current.stateLabel, ready: blockers.length === 0, complete: blockers.length === 0, criteriaReady: blockers.length === 0,
    changed: checked.changed || body !== facts.pull.body, blockers, [readbackFacts]: { ...facts, pull: { ...facts.pull, body } } };
}
