import { abbreviateCommitSha } from '../model/git-identity.js';
import { ciSnapshot } from '../ci/ci.js';
import { decisionCarryover } from '../config/decision-carryover.js';
import { decisionsFor, resolvedDecision } from '../publication/decisions.js';
import { currentResult } from '../publication/github-body.js';
import { nativeResult } from './pr-native-evidence.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';

export function outcomeRow(row: ReadinessConfig['outcomes'][number], config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {
  const metadata = facts.metadata;
  const { native, purpose, resolved, decision } = decisionEvidence(row, config, facts, verifiedCi);
  const outcome = workerEvidence(row, config, facts);
  const result = scopedResult(native, outcome, decision, resolved, purpose, metadata, config);
  return { id: row.id, source: row.source, meaning: row.meaning, requiredForDelivery: row.requiredForDelivery || Object.values(config.decisions ?? {}).some(p => p.criterion === row.id), sourceRefs: [`https://github.com/${config.repository}/issues/${config.issue}`], ...result, sha: facts.pull.head.sha, cycle: metadata?.assignment?.workCycle ?? 'unknown', next: result.verdict === 'passed' ? 'No action for this scoped criterion' : resolved?.recheck ?? row.next };
}

function decisionEvidence(row: ReadinessConfig['outcomes'][number], config: ReadinessConfig, facts: PrObservation, verifiedCi?: ReturnType<typeof ciSnapshot> | null) {
  const metadata = facts.metadata;
  const native = nativeResult(row.source, config, facts, verifiedCi);
  const purpose = Object.keys(decisionsFor(config)).find(p => decisionsFor(config)[p].criterion === row.id) ?? (row.source === 'review' ? 'review' : 'acceptance');
  const resolved = row.source === 'ci' || row.source === 'result' ? null : resolvedDecision(config, metadata, purpose, row.id, facts.pull.head.sha, facts.pull.base?.sha);
  const decision = resolved?.decision;
  if ((row.source === 'review' || row.source === 'decision') && config.decisions && config.decisions[purpose] && !decision && native.verdict !== 'blocked') {
    native.verdict = 'unknown'; native.status = '❔ unknown — configured independent decisions missing';
  }
  return { native, purpose, resolved, decision };
}

function workerEvidence(row: ReadinessConfig['outcomes'][number], config: ReadinessConfig, facts: PrObservation) {
  const metadata = facts.metadata;
  const resultSha = metadata?.progress?.sha;
  const carriedResult = row.source === 'result' && resultSha && facts.pull.base && decisionCarryover({ approved: resultSha, head: facts.pull.head.sha, base: facts.pull.base.sha, root: config.root }).carry;
  const outcome = row.source === 'result' ? currentResult(metadata, row.id, carriedResult ? resultSha : facts.pull.head.sha) : null;
  return outcome;
}

function scopedResult(native: ReturnType<typeof nativeResult>, outcome: ReturnType<typeof workerEvidence>, decision: ReturnType<typeof decisionEvidence>['decision'], resolved: ReturnType<typeof decisionEvidence>['resolved'], purpose: string, metadata: PrObservation['metadata'], config: ReadinessConfig) {
  const icons = { passed: '✅ passed', failed: '❌ failed', pending: '⏳ pending', blocked: '⛔ blocked', unknown: '❔ unknown' };
  if (outcome) return { verdict: outcome.verdict, status: `${icons[outcome.verdict]} — worker result: ${outcome.summary ?? 'See the PR description'}`, owner: `${metadata!.progress!.role} / ${metadata!.assignment!.owner}`, refs: outcome.evidence };
  if (!decision || native.verdict === 'blocked') return native;
  return { verdict: decision.verdict, status: `${icons[decision.verdict]} — ${decision.reason}${resolved!.carriedFrom ? `; ${purpose} ✅ (carried from ${abbreviateCommitSha(resolved!.carriedFrom)})` : ''}`,
    owner: `${decision.role} / ${decision.sessionId}`, refs: [`https://github.com/${config.repository}/issues/${config.issue}`, ...decision.evidence] };

}
