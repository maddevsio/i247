import { decisionCarryover } from '../config/decision-carryover.js';
import { decisionStage, workflowStages } from '../config/workflow.js';
import { currentResult, type BodyState } from './github-body.js';
import { ciSnapshot } from '../ci/ci.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import { decisionsFor } from '../config/decision-policy.js';

/** One owning result lookup retains published scope and proven base-merge authority. */
export function workflowResult(config: ReadinessConfig, state: BodyState | null, scope: string, sha: string, base?: string) {
  const approved = state?.progress?.sha;
  const revision = approved && base && decisionCarryover({ approved, head: sha, base, root: config.root }).carry ? approved : sha;
  return currentResult(state, scope, revision);
}

/** Existing evidence supplies executable gates; transition prose remains guidance. */
export function requireWorkflowEntry(config: ReadinessConfig, state: BodyState, purpose: string, sha: string, decisionPassed: (purpose: string, scope: string) => boolean, base?: string) {
  const stages = workflowStages(config.workflow!);
  const target = decisionStage(config.workflow, purpose);
  if (!target) throw new VerbRefusal(`Decision ${purpose} has no configured workflow stage`);
  if (target.declaredRequires && target.requires.some(row => row.source === 'result') && !publishedCurrentResult(state, sha)) throw new VerbRefusal(`Current task-impl required for ${sha}`);
  const passed = (row: typeof target.requires[number]) => {
    if (row.source === 'result') return workflowResult(config, state, row.id, sha, base)?.verdict === 'passed';
    if (row.source !== 'ci') {
      const stage = stages.find(item => item.criteria.some(criterion => criterion.id === row.id));
      const name = Object.entries(decisionsFor(config)).find(([, policy]) => policy.criterion === row.id)?.[0];
      return decisionPassed(name ?? (stage && 'decision' in stage.owner ? stage.owner.decision : purpose), row.id);
    }
    const pr = state.requests.find(r => r.id === state.progress?.operationId)?.publication?.pr;
    return Boolean(pr && ciSnapshot(config, { sha, pr: String(pr), allowPreviousBase: true }).status === 'success');
  };
  const criterion = target.requires.find(row => !passed(row));
  if (!criterion) return;
  const stage = stages.find(item => item.criteria.some(row => row.id === criterion.id));
  if (criterion.source === 'ci') throw new VerbRefusal(`Workflow entry requires green CI for ${sha}`);
  if (criterion.source === 'result') throw new VerbRefusal(`Workflow entry requires ${criterion.id} passed for ${sha}`);
  throw new VerbRefusal(`Earlier decision ${stage && 'decision' in stage.owner ? stage.owner.decision : purpose} must be published and passed for ${sha}`);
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
