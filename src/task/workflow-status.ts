import type { FactoryConfig } from '../config/config.js';
import type { ReadinessConfig } from '../pr/observation.js';
import { readWorkflowTaskState, type WorkflowCandidate, type WorkflowDecisionRevision } from '../runtime/management-state.js';
import { ciSnapshot } from '../ci/ci.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { verifyWorkflowDecisionComment, WorkflowDecisionEvidenceError } from '../publication/workflow-decision-comment.js';
import { decisionsFor } from '../publication/decisions.js';
import { readTaskCandidatePull } from './candidate.js';
import type { DecisionStatus } from './status.js';

type WorkflowStatus = ReturnType<typeof observeWorkflowStatus>;

function currentRecordedCandidate(workflow: WorkflowStatus, requirementsCurrent: boolean) {
  const recorded = workflow?.task?.candidate;
  return Boolean(requirementsCurrent && recorded && recorded.head === workflow?.pull?.head.sha);
}

export function recordedCandidateResult(workflow: WorkflowStatus, requirementsCurrent: boolean) {
  return workflow?.factory.workflow?.management ? currentRecordedCandidate(workflow, requirementsCurrent) : undefined;
}

function declarativeBase(workflow: WorkflowStatus) {
  return workflow?.factory.workflow?.management ? workflow.pull?.base?.sha : undefined;
}

export function currentWorkflowDecisions(config: ReadinessConfig, requirementsCurrent: boolean, rows: DecisionStatus[], workflow?: WorkflowStatus) {
  const task = workflow?.task;
  if (!task?.candidate || !currentRecordedCandidate(workflow, requirementsCurrent)) return rows;
  const recorded = task.candidate;
  const ci = workflow?.ci;
  if (ci?.reason === 'pr_identity_changed') return rows.map(row => ({ ...row, recheck: 'The PR and CI observations differ. Recheck the current candidate.' }));
  const revision = observedDecisionRevision(ci, recorded.head, declarativeBase(workflow));
  return revision ? observeWorkflowDecisions(config, task, recorded, rows, revision) : rows;
}

function observedDecisionRevision(ci: ReturnType<typeof ciSnapshot> | null | undefined, head: string, observedBase?: string) {
  if (!ci || ci.candidate_sha !== head || !ci.tested_sha) return null;
  if (ci.status !== 'success' && (!observedBase || ci.status === 'stale' || ci.status === 'unavailable')) return null;
  const base = ci.base_sha ?? (ci.identity === 'head' && ci.tested_sha === head ? observedBase : undefined);
  return base ? { base, tested: ci.tested_sha } : null;
}

export function observeWorkflowStatus(config: ReadinessConfig, issue: number, { factory, path }: { factory: FactoryConfig; path: string }) {
  const continuous = factory.t3?.management?.params.issue === undefined;
  const task = readWorkflowTaskState(factory, path, issue, continuous && !factory.workflow?.management);
  if (continuous && !task) return undefined;
  const candidate = task?.candidate;
  if (!candidate) return { factory, task, pull: null, ci: null };
  const expectedRepository = repositoryAlias(config.repository).toLowerCase();
  if (repositoryAlias(candidate.repository).toLowerCase() !== expectedRepository) {
    throw new VerbRefusal('Recorded T3 candidate belongs to another GitHub repository.');
  }
  const pull = readTaskCandidatePull(config, candidate.pr, expectedRepository);
  const ci = observeWorkflowCandidateCi(config, pull);
  return { factory, task, pull, ci };
}

function observeWorkflowCandidateCi(config: ReadinessConfig, pull: ReturnType<typeof readTaskCandidatePull>) {
  const ci = ciSnapshot(config, { sha: pull.head.sha, pr: String(pull.number) });
  if (ci.identity === 'merge-result' && ci.base_sha
    && (ci.base_sha !== pull.base?.sha || ci.base_ref !== pull.base?.ref)) {
    return { ...ci, status: 'stale' as const, reason: 'pr_identity_changed' };
  }
  return ci;
}

function observeWorkflowDecisions(config: ReadinessConfig, state: NonNullable<ReturnType<typeof readWorkflowTaskState>>, candidate: WorkflowCandidate, rows: DecisionStatus[], revision: WorkflowDecisionRevision) {
  const policies = decisionsFor(config);
  return rows.map(row => {
    const purpose = row.purpose;
    if (purpose !== 'review' && purpose !== 'acceptance') return row;
    const policy = policies[purpose];
    if (!policy) return row;
    const decision = state.decisions.find(value => {
      return value.base === revision.base && value.tested === revision.tested
        && (value.purpose === purpose || (purpose === 'acceptance' && value.purpose === 'acceptance-retry'));
    });
    if (!decision || ![policy.verdicts.positive, policy.verdicts.negative].includes(decision.verdict)) return row;
    try {
      const published = verifyWorkflowDecisionComment(state.assignment, candidate, purpose, {
        ...decision, revision, retry: decision.purpose === 'acceptance-retry', marker: policy.marker, writer: config.bodyWriter,
      });
      return { ...row, decision: {
        verdict: decision.verdict === policy.verdicts.positive ? 'passed' as const : 'failed' as const,
        reason: decision.notes, sha: candidate.head, evidence: [published.html_url], at: published.created_at,
      } };
    } catch (error) {
      if (!(error instanceof WorkflowDecisionEvidenceError)) throw error;
      return { ...row, decision: null, recheck: error.message };
    }
  });
}
