import { decisionCarryover } from './decision-carryover.js';
import type { ReadinessConfig } from './pr-observation.js';
import { VerbRefusal } from './verb-refusal.js';
import type { FactoryConfig } from './config.js';
import { currentDecision, type BodyState } from './github-body.js';
type Contract = NonNullable<FactoryConfig['projects'][string]['githubReadiness']> & { root?: string };

/** Normalize legacy role selectors without changing their configured scope. */
export function decisionsFor(config: Pick<Contract, 'decisions' | 'decisionRoles'>) {
  if (config.decisions) return config.decisions;
  return Object.fromEntries(Object.entries(config.decisionRoles ?? {}).map(([purpose, roles]) => [purpose, {
    roles, criterion: '', marker: purpose === 'review' ? 'Review' : 'Acceptance',
    verdicts: purpose === 'review' ? { positive: 'approve', negative: 'changes' } : { positive: 'accept', negative: 'reject' },
    carryOverOnBaseMerge: true, humanHandoff: false, required: 'any' as const, kind: 'agent' as const, guidance: purpose === 'review' ? 'code-review' as const : 'product' as const,
  }]));
}

/** Aggregate only current independent receipts, once for each active assigned role. */
export function configuredDecision(config: Contract, state: BodyState | null, purpose: string, scope: string, sha: string) {
  const policy = decisionsFor(config)[purpose];
  if (!policy) return null;
  if (policy.required === 'any') {
    const decisions = policy.roles.map(role => currentDecision(state, purpose, scope, sha, [role]));
    return decisions.find(d => d?.verdict === 'passed') ?? currentDecision(state, purpose, scope, sha, policy.roles);
  }
  const assigned = state?.decisionAssignments.filter(a => a.active && a.workCycle === state.assignment?.workCycle && policy.roles.includes(a.role)) ?? [];
  const decisions = assigned.map(a => currentDecision(state, purpose, scope, sha, [a.role]));
  return decisions.find(d => d && d.verdict !== 'passed') ?? (decisions.length && decisions.every(d => d !== null) ? decisions.at(-1)! : null);
}

/** Product evidence stays in the same published notes; empty headings prove nothing. */
export function validateDecisionNotes(policy: ReturnType<typeof decisionsFor>[string], verdict: string, notes: string) {
  if (policy.kind === 'human') throw new VerbRefusal('Human decisions are reserved; agent publication unavailable');
  if (![policy.verdicts.positive, policy.verdicts.negative].includes(verdict)) throw new VerbRefusal('Invalid configured decision verdict');
  if (policy.guidance !== 'product') return;
  const sections = policy.humanHandoff ? ['Checked', 'For a human'] : ['Checked'];
  for (const section of sections) {
    const heading = new RegExp('^(#{1,6}) +'+section+' *\\r?\\n', 'm').exec(notes);
    const content = heading && notes.slice(heading.index + heading[0].length).split(new RegExp('^#{1,'+heading[1].length+'} +', 'm'))[0];
    if (!content?.trim()) throw new VerbRefusal(`Product NOTES require a nonempty ${section} section`);
  }
}

/** Explicit purpose roles authorize decisions; legacy configs retain their capability guards. */
export function decisionPermission(config: Contract, purpose: string) {
  return config.decisions ? 'github.decision' : purpose === 'acceptance' ? 'acceptance.record' : 'review.record';
}

/** Later purposes use the same exact-head prerequisites for assignment and recording. */
export function earlierDecisionScopes(config: ReadinessConfig, purpose: string) {
  const policies = Object.entries(decisionsFor(config));
  return policies.slice(0, policies.findIndex(([name]) => name === purpose)).flatMap(([name, policy]) => {
    const scope = policy.criterion || config.outcomes.find(row => row.source === (name === 'review' ? 'review' : 'decision'))?.id;
    return scope ? [{ purpose: name, scope }] : [];
  });
}

export function requireEarlierDecisions(config: ReadinessConfig, state: BodyState, purpose: string, sha: string) {
  for (const earlier of earlierDecisionScopes(config, purpose)) {
    if (configuredDecision(config, state, earlier.purpose, earlier.scope, sha)?.verdict !== 'passed') throw new VerbRefusal(`Earlier decision ${earlier.purpose} must be published and passed for ${sha}`);
  }
}

/** Carry published receipts through proven base merges without rewriting their identity or SHA. */
export function resolvedDecision(config: Contract, state: BodyState | null, purpose: string, scope: string, sha: string, base?: string): { decision: ReturnType<typeof configuredDecision>; carriedFrom?: string | null; recheck?: string | null } {
  const exact = configuredDecision(config, state, purpose, scope, sha);
  if (exact) return { decision: exact, carriedFrom: null, recheck: null };
  const policy = decisionsFor(config)[purpose];
  if (!policy || !state || !base || policy.carryOverOnBaseMerge === false) return { decision: null, carriedFrom: null, recheck: null };
  const candidates = policy.roles.map(role => roleDecision(config, state, purpose, scope, role, sha, base));
  const passed = candidates.filter(c => c.decision);
  const assigned = state.decisionAssignments.filter(a => a.active && a.workCycle === state.assignment?.workCycle && policy.roles.includes(a.role));
  const enough = policy.required === 'any' ? passed.length > 0 : assigned.length > 0 && assigned.every(a => passed.some(c => c.decision!.role === a.role));
  const decision = enough ? passed[0]!.decision : null;
  return { decision, carriedFrom: decision?.sha ?? null, recheck: candidates.find(c => c.recheck)?.recheck ?? null };
}


/** Preserve the effective receipt and latest supersession fact without reviving older approvals. */
export function roleDecision(config: Pick<Contract, 'decisions' | 'decisionRoles' | 'root'>, state: BodyState, purpose: string, scope: string, role: string, sha: string, base?: string) {
  const policy = decisionsFor(config)[purpose];
  const latest = state.decisions.findLast(d => d.purpose === purpose && d.role === role && d.scope.includes(scope));
  const decision = latest && currentDecision(state, purpose, scope, latest.sha, [role]);
  const retainedId = policy.carryOverOnBaseMerge === false ? null : latest?.id ?? null;
  if (!decision || decision.verdict !== 'passed' || policy.carryOverOnBaseMerge === false) return { decision: null, recheck: null, retainedId };
  const comparison = base ? decisionCarryover({ approved: decision.sha, head: sha, base, root: config.root }) : { carry: false, reason: 'git evidence unavailable' };
  const unavailable = comparison.reason === 'git evidence unavailable';
  return { decision: comparison.carry ? decision : null,
    recheck: comparison.recheck ?? (unavailable ? 'Carry-over unavailable: git evidence unavailable' : null),
    retainedId: comparison.carry || unavailable ? decision.id : retainedId };
}
