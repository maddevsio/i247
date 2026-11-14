import { decisionCarryover } from './decision-carryover.js';
import { workflowStages } from './workflow.js';
import { currentResult, type BodyState } from '../github/github-body.js';
import { ciSnapshot } from '../ci/ci.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';

/** Existing evidence supplies executable gates; transition prose remains guidance. */
export function requireWorkflowEntry(config: ReadinessConfig, state: BodyState, purpose: string, sha: string, base?: string) {
  if (!config.workflow) return;
  const stages = workflowStages(config.workflow);
  const index = stages.findIndex(stage => 'decision' in stage.owner && stage.owner.decision === purpose);
  if (index < 0) throw new VerbRefusal(`Decision ${purpose} has no configured workflow stage`);
  const criteria = stages.slice(0, index).flatMap(stage => stage.criteria);
  const approved = state.progress?.sha;
  const revision = approved && base && decisionCarryover({ approved, head: sha, base, root: config.root }).carry ? approved : sha;
  for (const row of criteria.filter(row => row.source === 'result')) {
    if (currentResult(state, row.id, revision)?.verdict !== 'passed') throw new VerbRefusal(`Workflow entry requires ${row.id} passed for ${sha}`);
  }
  if (!criteria.some(row => row.source === 'ci')) return;
  const pr = state.requests.find(r => r.id === state.progress?.operationId)?.publication?.pr;
  if (!pr || ciSnapshot(config, { sha, pr: String(pr), allowPreviousBase: true }).status !== 'success') throw new VerbRefusal(`Workflow entry requires green CI for ${sha}`);
}

/** Assignment retries obey the same configured initial ownership as new writes. */
export function requireWorkflowRole(config: ReadinessConfig, role: string) {
  if (config.workflow && !config.workflow.stages[config.workflow.initial].roles.includes(role)) throw new VerbRefusal('Primary role must own the configured initial workflow stage');
}
