import { decisionsFor } from '../config/decision-policy.js';
import { currentDecision, type BodyState } from './github-body.js';
import { decisionCarryover } from '../config/decision-carryover.js';
import type { FactoryConfig } from '../config/config.js';
type Contract = NonNullable<FactoryConfig['projects'][string]['githubReadiness']> & { root?: string };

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

/** Preserve the effective receipt and latest supersession fact without reviving older approvals. */
export function roleDecision(config: Pick<Contract, 'decisions' | 'decisionRoles' | 'root'>, state: BodyState, purpose: string, scope: string, role: string, sha: string, base?: string) {
  const policy = decisionsFor(config)[purpose];
  const latest = state.decisions.findLast(d => d.purpose === purpose && d.role === role && d.scope.includes(scope));
  const decision = latest && currentDecision(state, purpose, scope, latest.sha, [role]);
  const retainedIds = policy.carryOverOnBaseMerge === false ? [] : [latest, decision].flatMap(value => value ? [value.id] : []);
  if (!decision || decision.verdict !== 'passed' || policy.carryOverOnBaseMerge === false) return { decision: null, recheck: null, retainedIds };
  const comparison = base ? decisionCarryover({ approved: decision.sha, head: sha, base, root: config.root }) : { carry: false, reason: 'git evidence unavailable' };
  const unavailable = comparison.reason === 'git evidence unavailable';
  return { decision: comparison.carry ? decision : null,
    recheck: comparison.recheck ?? (unavailable ? 'Carry-over unavailable: git evidence unavailable' : null),
    retainedIds };
}
