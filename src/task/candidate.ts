import { abbreviateCommitSha } from '../model/git-identity.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import * as decisionOwnership from './decision-assignees.js';
import { decisionStage, deliveryStages, deliveryStageRoles, firstIncompleteWorkflowStage, observedWorkflowStage, reviewEvidenceRequired, workflowStages } from '../config/workflow.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { integrationFields, prIntegration } from '../pr/integration.js';
import { z } from 'zod';
import { ciSnapshot } from '../ci/ci.js';
import { baseBehind, github, type ReadinessConfig } from '../pr/observation.js';
import type { projectTaskStatus } from './status.js';
import { decisionsFor } from '../publication/decisions.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { verdictText } from '../output/status-summary.js';

import type { FactoryConfig } from '../config/config.js';
import { submissionRoles } from '../board/action-roles.js';

type Status = ReturnType<typeof projectTaskStatus>;
type WorkflowCandidateObservation = Status['workflowCandidate'];

/** One summary shared by task status and coordinator restart inventory. */
export function taskSummary(status: Status, ci?: ReturnType<typeof ciSnapshot> | null) {
  return [`result ${resultSummary(candidateRevision(status), ci)}`,
    `CI ${ci ? ({ success: '✅', failure: '❌', pending: '⏳', cancelled: '❌ cancelled', 'no-run': '❔ no run', stale: '❔ stale', unavailable: '❔ unavailable' })[ci.status] : '❔ unobserved'}`,
    ...status.decisions.map(d => `${d.purpose} ${verdictText(d.decision?.verdict ?? 'unknown')}${d.carriedFrom ? ` (carried from ${abbreviateCommitSha(d.carriedFrom)})` : ''}`)].join(' · ');
}

function resultSummary(revision: string | undefined, ci: Parameters<typeof taskSummary>[1]): string {
  if (!revision) return '❔ missing';
  const short = abbreviateCommitSha(revision);
  if (ci?.status === 'success' && ci.candidate_sha === revision) return `✅ verified ${short}`;
  const requirement = ci?.status === 'success' ? 'current-head result required' : 'exact-head CI required';
  return `❔ reported ${short} (${requirement})`;
}

/** Replace historical worker instructions only when current candidate evidence permits it. */
export function taskCandidate(config: ReadinessConfig, status: Status, factory: FactoryConfig, workflow?: WorkflowCandidateObservation) {
  const evidence = observeCandidate(config, status, workflow);
  const { candidate, ci, projected } = evidence;
  const retainedReview = !workflow && evidence.current && retainedReviewEligible(config, evidence);
  projectDeliveredCandidate(config, evidence, factory, workflow?.delivered);
  if (status.nativeState === 'open' && !status.publication.some(p => p.status === 'pending')) {
    if (candidateRevision(status) && (status.source !== 'workflow-sqlite' || status.requirementsCurrent)) projectOpenCandidate(config, evidence, factory, retainedReview);
    else if (status.requirementsCurrent) projectUnreportedCandidate(config, evidence);
  }
  return { ...projected, stage: (retainedReview ? decisionStage(config.workflow, 'review')?.id : undefined) ?? observedWorkflowStage(config.workflow, row => candidateCriterionPassed(config, evidence, row), status.nativeState === 'closed' && candidate?.merged === true), pull: candidate, ci, summary: taskSummary(projected, ci) };
}

function readCandidate(config: ReadinessConfig, status: Status) {
  const reference = status.progress?.refs.find(ref => new RegExp(`^https://github\\.com/${repositoryAlias(config.repository)}/pull/[1-9][0-9]*$`).test(repositoryAlias(ref)));
  const pr = status.candidatePr ?? (reference ? Number(reference.split('/').at(-1)) : null);
  return pr ? readTaskCandidatePull(config, pr) : null;
}

export function readTaskCandidatePull(config: ReadinessConfig, pr: number, expectedRepository?: string) {
  const received = github(`repos/${config.repository}/pulls/${pr}`);
  const pull = candidatePullSchema.parse(received);
  if (expectedRepository) {
    const identity = candidateRepositories.parse(received);
    if (pull.number !== pr || [identity.head.repo, identity.base?.repo].some(repo => !repo || repositoryAlias(repo.full_name).toLowerCase() !== expectedRepository)) {
      throw new VerbRefusal('The live GitHub pull request differs from the recorded T3 candidate identity.');
    }
  }
  return pull;
}

function candidateDecisions(status: Status, candidate: ReturnType<typeof readCandidate>) {
  return candidate?.head.sha === (status.candidate ?? status.progress?.revision) ? status.decisions : status.decisions.map(d => ({ ...d, decision: null }));
}

function candidateRevision(status: Status) {
  return status.source === 'workflow-sqlite' ? status.candidate : status.progress?.revision;
}

function observeCandidate(config: ReadinessConfig, status: Status, workflow?: WorkflowCandidateObservation) {
  const candidate = workflow ? workflow.pull : readCandidate(config, status);
  const revision = candidateRevision(status);
  let ci = workflow ? workflow.ci : observeLegacyCi(config, revision, candidate);
  const current = candidate?.head.sha === revision;
  if (ci && candidate && ci.candidate_sha !== candidate.head.sha) ci = { ...ci, status: 'stale', reason: 'pr_identity_changed' };
  const behind = candidateDistance(config, candidate, ci, workflow);
  const integration = candidate ? prIntegration(candidate, behind, status.owner, config.delivery.freshness) : null;
  const decisions = candidateDecisions(status, candidate);
  const projected = { ...status, decisions };
  return { status, candidate, ci, current, behind, integration, decisions, projected };
}

function candidateDistance(config: ReadinessConfig, candidate: ReturnType<typeof readCandidate>, ci: ReturnType<typeof ciSnapshot> | null,
  workflow?: WorkflowCandidateObservation) {
  if (!candidate || (workflow && ci?.reason === 'pr_identity_changed')) return null;
  return baseBehind(config, candidate, Boolean(workflow));
}

function observeLegacyCi(config: ReadinessConfig, revision: string | undefined, candidate: ReturnType<typeof readCandidate>) {
  return revision ? ciSnapshot(config, { sha: candidate?.head.sha ?? revision, ...(candidate ? { pr: String(candidate.number) } : {}) }) : null;
}

type CandidateEvidence = ReturnType<typeof observeCandidate>;

function projectDeliveredCandidate(config: ReadinessConfig, evidence: CandidateEvidence, factory: FactoryConfig, delivered?: boolean) {
  const { status, candidate, projected } = evidence;
  if (status.nativeState !== 'closed' || !candidate?.merged) return;
  const recorded = delivered && status.candidate === candidate.head.sha ? true : status.delivery?.pr === candidate.number && status.delivery.sha === candidate.head.sha;
  projected.phase = recorded ? 'Delivered — merge and closure recorded' : 'Delivered (record pending)';
  projected.reason = 'GitHub reports the candidate merged and the issue closed.';
  const route = deliveryOwner(config, factory);
  if (typeof route !== 'string') projected.next = route.diagnostic;
  else projected.next = recorded ? `Report verified delivery to the ${route}` : `Retry: i247 deliver --config <config> --role ${route} --session <actual-delivery-session> --issue ${status.issue} --pr ${candidate.number}`;
  projected.trigger = recorded ? 'Explicit follow-up' : 'Delivery record read back after retry';
}

function projectOpenCandidate(config: ReadinessConfig, evidence: CandidateEvidence, factory: FactoryConfig, retainedReview: boolean) {
  if (projectCandidateRecheck(evidence)) return;
  const { candidate, current, projected, integration, behind } = evidence;

  if (!candidate || !current || candidate.state !== 'open' || candidate.merged) {
    projected.phase = '⏳ pending — current candidate result required';
    projected.next = projected.source === 'workflow-sqlite'
      ? 'Reconcile the live PR with the recorded T3 candidate.'
      : 'Reconcile the live PR and publish task-impl for its current head';
  } else if (integration) {
    projected.phase = `⏳ pending — ${integration.criterion}`;
    projected.reason = integration.criterion;
    projected.next = `${integration.owner}: ${integration.next}`;
    projected.trigger = 'Current base integration and mergeability verified';
  } else if (behind === null && config.delivery.freshness === 'head-contains-base') {
    projected.phase = '⏳ pending — base ancestry unknown';
    projected.reason = 'Current base integration must be verified before delivery.';
    projected.next = `${submissionRoles(factory).replace(/^./, character => character.toUpperCase())}: verify base ancestry; behind the PR base — merge its remote branch, rerun CI, task-impl`;
    projected.trigger = 'Current base integrated and exact-head evidence published';
  } else projectVerification(config, evidence, factory, retainedReview);
}

function projectCandidateRecheck({ projected, ci }: CandidateEvidence) {
  if (projected.source !== 'workflow-sqlite' || ci?.reason !== 'pr_identity_changed') return false;
  projected.phase = '⏳ pending — recheck the current candidate';
  projected.next = 'Recheck the PR and exact CI because the observed candidate changed.';
  return true;
}

function projectVerification(config: ReadinessConfig, evidence: CandidateEvidence, factory: FactoryConfig, retainedReview: boolean) {
  const { projected, ci } = evidence;
  if (projectEligibleReview(config, evidence)) {
    return;
  } else if (retainedReview) {
    projectCandidateDecisions(config, evidence);
    const review = candidateDecisionNext(config, evidence.decisions.find(row => row.purpose === 'review')!, projected);
    projected.next = ci?.status === 'failure' ? `CI operator: inspect current CI failure; ${review}` : review;
  } else if (ci?.reason === 'merge_result_base_stale' && projectRefreshPrerequisite(config, evidence)) {
    return;
  } else if (projectWorkflowHint(config, evidence)) {
    return;
  } else if (!config.workflow && decisionBeforeCi(config, evidence)) {
    projectCandidateDecisions(config, evidence);
  } else if (ci?.status !== 'success') {
    projectCandidateCi(config, evidence, factory);
  } else {
    projectCandidateDecisions(config, evidence);
  }
}

function projectEligibleReview(config: ReadinessConfig, evidence: CandidateEvidence) {
  const { projected, decisions, ci, status } = evidence;
  const workflow = status.source === 'workflow-sqlite';
  if (!config.workflow && !workflow) return false;
  const review = decisions.find(d => d.purpose === 'review');
  if (!review) return false;
  if (review.decision?.verdict === 'failed') {
    projected.phase = '⏳ pending — review requested changes';
    projected.reason = 'The current-head review requested changes.';
    projected.next = workflow
      ? `${status.owner}: reconcile the requested changes in the assigned T3 task workflow before submitting a new candidate.`
      : `${status.owner}: correct the candidate and publish task-impl for the new head`;
    projected.trigger = 'Corrected candidate and new independent review';
    return true;
  }
  const stage = decisionStage(config.workflow, 'review');
  if (!stage || stage.requires.some(row => !candidateCriterionPassed(config, evidence, row)) || !missingDecisions(config, decisions).length) return false;
  if (ci?.status === 'success') return false;
  projectReviewAndCi(config, evidence, review);
  return true;
}

function projectReviewAndCi(config: ReadinessConfig, evidence: CandidateEvidence, review: Status['decisions'][number]) {
  const { projected, ci, status } = evidence;
  if (ci?.reason === 'merge_result_base_stale' && !review.decision) {
    projectCandidateDecisions(config, evidence);
    projected.next = candidateDecisionNext(config, review, projected);
    return;
  }
  const action = review.decision?.verdict === 'passed' ? '' : `; ${candidateDecisionNext(config, review, projected)}`;
  projected.phase = '⏳ pending — CI and independent review';
  projected.reason = 'Delivery requires current-head approval and current-base green CI.';
  projected.next = `${reviewCiAction(ci, status.owner)}${action}`;
  projected.trigger = 'Current-head review and current-base CI pass';
}

function retainedReviewEligible(config: ReadinessConfig, evidence: CandidateEvidence) {
  const { ci, candidate, decisions } = evidence;
  const stage = decisionStage(config.workflow, 'review');
  if (!stage || !stage.requires.some(row => row.source === 'ci') || !candidate || !ci || ci.status === 'success') return false;
  if (!decisions.some(row => row.purpose === 'review' && !row.decision)) return false;
  if (stage.requires.some(row => row.source !== 'ci' && !candidateCriterionPassed(config, evidence, row))) return false;
  return ciSnapshot(config, { sha: candidate.head.sha, pr: String(candidate.number), allowPreviousBase: true }).status === 'success';
}

function reviewCiAction(ci: CandidateEvidence['ci'], owner: Status['owner']) {
  return ci?.status === 'failure' ? `${owner}: inspect CI and correct the candidate` : 'Observe exact-candidate CI';
}

function projectCandidateCi(config: ReadinessConfig, evidence: CandidateEvidence, factory: FactoryConfig) {
  const { projected, ci } = evidence;
  projected.phase = `⏳ pending — ${config.delivery.freshness === 'head-contains-base' ? 'exact-head' : 'merge-result'} CI required`;
  if (staleBaseHandled(config, ci, evidence.decisions)) {
    const route = deliveryOwner(config, factory);
    projected.next = typeof route === 'string' ? `${route}: run guarded deliver (refreshes base CI)` : route.diagnostic;
  } else if (ci?.status === 'pending' && config.delivery.freshness === 'merge-result') {
    projected.next = 'Observe existing exact-candidate CI; do not dispatch a duplicate; retain task-impl, review and acceptance';
  } else if (ci?.status === 'failure' || ci?.status === 'cancelled') {
    projected.next = 'CI operator: inspect CI failure and correct the candidate before retrying';
  } else if (config.delivery.freshness === 'head-contains-base') {
    projected.next = 'Obtain green CI for this exact head, then verify the recorded decisions';
  } else {
    projected.next = ci?.reason === 'merge_result_base_stale' ? 'Guarded deliver obtains current-base CI only for its selected candidate; retain task-impl, review and acceptance' : 'CI operator: follow ci-status to dispatch current merge-result CI if suggested; retain task-impl, review and acceptance';
  }
}

/** Resolve the role that runs guarded delivery from the configured workflow, never a role-name literal. */
function deliveryOwner(config: ReadinessConfig, factory: FactoryConfig) {
  const roles = [...new Set(config.workflow ? deliveryStageRoles(config.workflow) : [])];
  if (!roles.length) return { diagnostic: 'Missing workflow delivery route; configure an explicit delivery stage owner and transition to the terminal stage' };
  if (roles.length > 1) return { diagnostic: `Ambiguous workflow delivery route: ${roles.join(', ')}; select one explicit delivery role before retrying` };
  const role = roles[0];
  const permissions = factory.roles[role]?.permissions;
  if (!permissions?.includes('github.update') || !permissions.includes('delivery.execute')) return { diagnostic: `Invalid workflow delivery role ${role}; configure github.update and delivery.execute permissions before retrying` };
  return role;
}

function candidateCriterionPassed(config: ReadinessConfig, { status, decisions, ci }: CandidateEvidence, row: ReadinessConfig['outcomes'][number]) {
  if (row.source === 'result') return status.criteria.find(criterion => criterion.id === row.id)?.verdict === 'passed';
  if (row.source === 'ci') return ci?.status === 'success' || staleBaseHandled(config, ci, decisions);
  return decisions.some(decision => decision.scope === row.id && decision.decision?.verdict === 'passed');
}

/** A stale merge-result base with every required decision passed is refreshed by guarded delivery, not a CI operator. */
function staleBaseHandled(config: ReadinessConfig, ci: CandidateEvidence['ci'], decisions: Status['decisions']) {
  return ci?.reason === 'merge_result_base_stale' && missingDecisions(config, decisions).length === 0;
}

function projectWorkflowHint(config: ReadinessConfig, evidence: CandidateEvidence) {
  if (!config.workflow) return false;
  const { projected, decisions } = evidence;
  const incomplete = firstIncompleteWorkflowStage(workflowStages(config.workflow), row => candidateCriterionPassed(config, evidence, row));
  if (!incomplete || incomplete.criterion.source === 'ci') return false;
  const { stage, criterion } = incomplete;
  if ('decision' in stage.owner) {
    const prerequisite = stage.requires.find(row => !candidateCriterionPassed(config, evidence, row));
    if (prerequisite) {
      const decision = decisions.find(row => row.scope === prerequisite.id);
      projected.next = decision ? candidateDecisionNext(config, decision, projected) : prerequisite.next;
      return true;
    }
    projectCandidateDecisions(config, evidence);
    projected.next = candidateDecisionNext(config, decisions.find(decision => decision.scope === criterion.id)!, projected);
  } else projected.next = `${stage.roles.join(', ')}: ${criterion.next}`;
  return true;
}

function projectCandidateDecisions(config: ReadinessConfig, evidence: CandidateEvidence) {
  const { decisions, projected } = evidence;
  const missing = missingDecisions(config, decisions);
  if (!missing.length && projectDeliveryPrerequisite(config, evidence)) return;
  projected.phase = missing.length ? '⏳ pending — independent decisions required' : '✅ ready — candidate evidence complete';
  projected.reason = missing.length ? 'Required current-head decisions are missing or not passed.' : 'Current result, exact-head CI and required independent decisions passed.';
  projected.next = missing.length ? missing.filter(d => (evidence.ci?.status === 'success' || beforeCi(config, d.scope))).map(d => candidateDecisionNext(config, d, projected)).join('; ') : 'Verify current main is integrated, then deliver this exact candidate through the guarded delivery command';
  projected.trigger = missing.length ? 'Missing current-head decisions published and passed' : 'Guarded delivery for this exact head';
}

function projectRefreshPrerequisite(config: ReadinessConfig, evidence: CandidateEvidence) {
  const missing = missingDecisions(config, evidence.decisions);
  if (!missing.length) return projectDeliveryPrerequisite(config, evidence);
  if (!missing.some(row => row.purpose === 'review')) return false;
  const prerequisite = reviewEvidenceRequired(config.workflow, row => candidateCriterionPassed(config, evidence, row));
  if (!prerequisite) return false;
  evidence.projected.next = prerequisite.next;
  return true;
}

function projectDeliveryPrerequisite(config: ReadinessConfig, evidence: CandidateEvidence) {
  if (!config.workflow) return false;
  const unmet = deliveryStages(config.workflow).flatMap(stage => stage.requires)
    .find(row => row.source !== 'ci' && !candidateCriterionPassed(config, evidence, row));
  if (!unmet) return false;
  const { projected } = evidence;
  projected.phase = '⏳ pending — delivery prerequisite required';
  projected.reason = `Missing evidence for ${unmet.id}.`;
  projected.next = `${unmet.id}: ${unmet.next}`;
  projected.trigger = 'Configured delivery prerequisites passed';
  return true;
}

/** Required decisions for delivery that are not yet passed on the current head. */
function missingDecisions(config: ReadinessConfig, decisions: Status['decisions']) {
  return decisions.filter(d => (config.outcomes.some(row => row.id === d.scope && row.requiredForDelivery) || Object.values(config.decisions ?? {}).some(policy => policy.criterion === d.scope)) && d.decision?.verdict !== 'passed');
}

function candidateDecisionNext(config: ReadinessConfig, d: Status['decisions'][number], status: Status) {
  if (status.source === 'workflow-sqlite') return `Read the T3 workflow for the current-head ${d.purpose}.`;
  const action = decisionOwnership.awaitingDecision(status, d.scope) ?? `Assign/record ${d.purpose} (${decisionsFor(config)[d.purpose].kind === 'human' ? 'human' : decisionsFor(config)[d.purpose].roles.join(', ')}) for this head`;
  return `${action}${d.recheck ? `: ${d.recheck}` : ''}`;
}

function beforeCi(config: ReadinessConfig, scope: string) {
  const outcomes = config.outcomes;
  const ci = outcomes.findIndex(row => row.source === 'ci' && row.requiredForDelivery);
  return ci < 0 || outcomes.findIndex(row => row.id === scope) < ci;
}

function decisionBeforeCi(config: ReadinessConfig, evidence: CandidateEvidence) {
  return evidence.decisions.some(decision => beforeCi(config, decision.scope) && decision.decision?.verdict !== 'passed'
    && config.outcomes.some(row => row.id === decision.scope && (row.requiredForDelivery || Object.values(config.decisions ?? {}).some(policy => policy.criterion === row.id))));
}

function projectUnreportedCandidate(config: ReadinessConfig, evidence: CandidateEvidence) {
  const policies = decisionsFor(config);
  const row = (config.workflow ? workflowStages(config.workflow).flatMap(stage => stage.criteria) : config.outcomes).find(row => row.requiredForDelivery || Object.values(policies).some(policy => policy.criterion === row.id));
  if (!row || row.source === 'result') return;
  const purpose = evidence.decisions.find(decision => decision.scope === row.id)?.purpose;
  const policy = purpose ? policies[purpose] : undefined;
  evidence.projected.phase = '⏳ pending — configured outcome required';
  evidence.projected.next = policy ? decisionOwnership.awaitingDecision(evidence.projected, row.id) ?? `Obtain independent ${purpose} (${policy.kind === 'human' ? 'human' : policy.roles.join(', ')})` : row.next;
}

const pullRepository = z.object({ repo: z.object({ full_name: z.string() }).nullish() });
const candidateRepositories = z.object({ head: pullRepository, base: pullRepository.optional() });
const candidatePullSchema = z.object({
  ...integrationFields, number: githubNumberSchema,
  head: z.object({ sha: commitShaSchema }), base: z.object({ sha: commitShaSchema, ref: z.string().optional() }).optional(),
  state: z.enum(['open', 'closed']), merged: z.boolean(),
});
