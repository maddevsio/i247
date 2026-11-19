import { decisionCarryover } from '../config/decision-carryover.js';
import { firstIncompleteWorkflowStage, workflowStages } from '../config/workflow.js';
import { currentResult, type BodyState } from './github-body.js';
import { ciSnapshot } from '../ci/ci.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';

/** One owning result lookup retains published scope and proven base-merge authority. */
export function workflowResult(config: ReadinessConfig, state: BodyState | null, scope: string, sha: string, base?: string) {
  const approved = state?.progress?.sha;
  const revision = approved && base && decisionCarryover({ approved, head: sha, base, root: config.root }).carry ? approved : sha;
  return currentResult(state, scope, revision);
}

/** Existing evidence supplies executable gates; transition prose remains guidance. */
export function requireWorkflowEntry(config: ReadinessConfig, state: BodyState, purpose: string, sha: string, decisionPassed: (purpose: string, scope: string) => boolean, base?: string) {
  const stages = workflowStages(config.workflow!);
  const index = stages.findIndex(stage => 'decision' in stage.owner && stage.owner.decision === purpose);
  if (index < 0) throw new VerbRefusal(`Decision ${purpose} has no configured workflow stage`);
  const parallel = purpose === 'review' && config.workflow!.parallelReview === true;
  if (parallel && !publishedCurrentResult(state, sha)) throw new VerbRefusal(`Current task-impl required for ${sha}`);
  const incomplete = firstIncompleteWorkflowStage(stages.slice(0, index), (row, stage) => {
    if (row.source === 'result') return workflowResult(config, state, row.id, sha, base)?.verdict === 'passed';
    if (row.source !== 'ci') return decisionPassed(('decision' in stage.owner ? stage.owner.decision : purpose), row.id);
    if (parallel) return true;
    const pr = state.requests.find(r => r.id === state.progress?.operationId)?.publication?.pr;
    return Boolean(pr && ciSnapshot(config, { sha, pr: String(pr), allowPreviousBase: true }).status === 'success');
  });
  if (!incomplete) return;
  const { criterion, stage } = incomplete;
  if (criterion.source === 'ci') throw new VerbRefusal(`Workflow entry requires green CI for ${sha}`);
  if (criterion.source === 'result') throw new VerbRefusal(`Workflow entry requires ${criterion.id} passed for ${sha}`);
  throw new VerbRefusal(`Earlier decision ${'decision' in stage.owner ? stage.owner.decision : purpose} must be published and passed for ${sha}`);
}

function publishedCurrentResult(state: BodyState, sha: string) {
  const progress = state.progress;
  if (!progress || progress.sha !== sha || progress.requirementsHash !== state.requirements.hash) return false;
  return state.requests.some(row => row.id === progress.operationId && row.publication?.status === 'published'
    && row.publication.error === null && row.publication.sha === sha && row.publication.workCycle === state.assignment?.workCycle);
}

/** Assignment retries obey the same configured initial ownership as new writes. */
export function requireWorkflowRole(config: ReadinessConfig, role: string) {
  if (config.workflow && !config.workflow.stages[config.workflow.initial].roles.includes(role)) throw new VerbRefusal('Primary role must own the configured initial workflow stage');
}
