import { requireWorkflowEntry } from './workflow-admission.js';
import { workflowStages } from '../config/workflow.js';
import { configuredDecision, roleDecision } from './decision-receipts.js';
export { configuredDecision, roleDecision } from './decision-receipts.js';
import { decisionsFor } from '../config/decision-policy.js';
export { decisionsFor, validateDecisionNotes, decisionPermission } from '../config/decision-policy.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { FactoryConfig } from '../config/config.js';
import type { BodyState } from './github-body.js';
type Contract = NonNullable<FactoryConfig['projects'][string]['githubReadiness']> & { root?: string };

/** Later purposes use the same prerequisites for assignment and recording. */
export function earlierDecisionScopes(config: ReadinessConfig, purpose: string) {
  const configured = decisionsFor(config);
  const policies = config.workflow ? workflowStages(config.workflow)
    .flatMap(stage => 'decision' in stage.owner ? [[stage.owner.decision, configured[stage.owner.decision]] as const] : []) : Object.entries(configured);
  return policies.slice(0, policies.findIndex(([name]) => name === purpose)).flatMap(([name, policy]) => {
    const scope = policy.criterion || config.outcomes.find(row => row.source === (name === 'review' ? 'review' : 'decision'))?.id;
    return scope ? [{ purpose: name, scope }] : [];
  });
}

export function requireEarlierDecisions(config: ReadinessConfig, state: BodyState, purpose: string, sha: string, base?: string) {
  if (config.workflow) return requireWorkflowEntry(config, state, purpose, sha, (name, scope) => resolvedDecision(config, state, name, scope, sha, base).decision?.verdict === 'passed', base);
  for (const earlier of earlierDecisionScopes(config, purpose)) {
    if (resolvedDecision(config, state, earlier.purpose, earlier.scope, sha, base).decision?.verdict !== 'passed') throw new VerbRefusal(`Earlier decision ${earlier.purpose} must be published and passed for ${sha}`);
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
