import { observeCleanBaseCi, observeExactHeadCi } from '../ci/clean-base-ci.js';
import { requireMergedWorkflowScope } from '../task/workflow-task-admission.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { deliveryPullResponse } from './pull-schema.js';
import { runWorkflowCheck } from '../runtime/workflow-check-process.js';
import { workflowRole } from '../runtime/workflow-role.js';
import { queueCapacity } from '../runtime/management-queue-scope.js';
import { z } from 'zod';
import { observeBaseBranch, observeMergeResult } from '../ci/merge-result.js';
import { requestSchema } from '../ci/evidence.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import { authorize, type Actor } from '../config/authorization.js';
import { loadConfig } from '../config/file.js';
import type { FactoryConfig } from '../config/config.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { baseBehind, github, readinessForIssue } from '../pr/observation.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { cleanupGithubMerges } from '../publication/github-merge-result.js';
import { checkWorkflowBatchApprovals, checkWorkflowDeliveryAdmission, verifyRecordedDeliveryApprovals } from '../publication/workflow-decisions.js';
import { assertManagementRunning, readWorkflowTaskState, type WorkflowAssignment, type WorkflowCandidate, type WorkflowDecisionRevision } from '../runtime/management-state.js';
import { requireDeliveryTaskFields } from '../task/delivery-verbs.js';
import { verbInput } from '../task/verb-input.js';
import { implementationRoute, verifyWorkflowPull } from '../task/workflow-implementation.js';
import { requireReleasedWriter, requireWorkflowWriter } from '../task/writer-release.js';
import { requireThrottle } from '../throttle/runtime.js';
import { closeAndReadback, mergeAndReadback } from './delivery.js';
import { deleteDeliveredBranch } from './branch.js';
import type { DeliveryPull } from './forge.js';
import { githubDelivery } from './github-delivery.js';
import { workflowBatchLimit } from './workflow-batch-state.js';
import { requireWorkflowScope } from './github-delivery-refusal.js';
import { requireDeliveryWriter } from './github-delivery-schema.js';
import { observeDeliveryVerification } from './github-delivery-verification.js';
import { finishWorkflowDelivery, pendingWorkflowDelivery, rememberWorkflowDelivery, type WorkflowDeliveryIntent } from './workflow-delivery-state.js';

const viewer = z.object({ login: z.string().min(1) });
const unmergeablePull = z.object({ mergeable: z.literal(false) });

type Route = ReturnType<typeof implementationRoute>;
type Settings = ReturnType<typeof readinessForIssue>;
type BatchRevision = { size: number; revision: WorkflowDecisionRevision; approval: WorkflowDecisionRevision; evidence: { candidate: string; run: string } };
type Selected = { assignment: WorkflowAssignment; candidate: WorkflowCandidate };

export async function deliverWorkflow(config: FactoryConfig, actor: Actor, raw: unknown, path: string, expected?: Selected, batch?: BatchRevision) {
  const input = verbInput.parse(raw);
  if (input.command !== 'deliver' || input.projectId !== config.id || (config.t3?.management?.params.issue !== input.issue && !queueCapacity(config))) {
    throw new VerbRefusal('Delivery requires the selected T3 installation and assigned issue.');
  }
  authorizeWorkflowDelivery(config, actor);
  const contract = config.githubReadiness;
  if (!contract) throw new VerbRefusal('T3 delivery requires the configured GitHub repository.');
  if (!expected) requireReleasedWriter(contract.testFixture, path);
  const route = implementationRoute(path, input.issue);
  const stored = readWorkflowTaskState(config, path, input.issue);
  if (!stored?.candidate || stored.candidate.pr !== input.pr
    || repositoryAlias(stored.candidate.repository).toLowerCase() !== repositoryAlias(contract.repository).toLowerCase()) {
    throw new VerbRefusal('Delivery requires the recorded T3 candidate for this issue and repository.');
  }
  const selected = { assignment: stored.assignment, candidate: stored.candidate };
  const admitWriter = async () => {
    if (expected) {
      requireAdmittedSelection(selected, expected);
      await requireWorkflowWriter(config, path, selected.assignment.run, 'i247-management');
    } else requireReleasedWriter(contract.testFixture, path);
    assertManagementRunning(config, path);
  };
  if (expected) await admitWriter();
  return withWorkflowDeliveryWriter(config, contract.repository, input.pr, batch, () =>
    executeWorkflowDelivery(config, actor, path, route, selected, admitWriter, batch));
}

function authorizeWorkflowDelivery(config: FactoryConfig, actor: Actor) {
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'delivery.execute');
  if (config.workflow?.management && actor.role !== workflowRole(config, 'delivery.execute')) {
    throw new VerbRefusal('Use the configured delivery stage owner for this workflow.');
  }
}

function withWorkflowDeliveryWriter<T>(config: FactoryConfig, repository: string, pr: number, batch: BatchRevision | undefined, operation: () => Promise<T>) {
  const execute = () => withIssueWriter(repository, pr, operation);
  return queueCapacity(config) && !batch ? withIssueWriter(repository, 0, execute) : execute();
}

function requireAdmittedSelection(selected: Selected, expected: Selected) {
  if (selected.assignment.run !== expected.assignment.run || selected.assignment.requirements !== expected.assignment.requirements
    || selected.assignment.issue !== expected.assignment.issue || selected.candidate.pr !== expected.candidate.pr
    || selected.candidate.head !== expected.candidate.head || selected.candidate.repository !== expected.candidate.repository) {
    throw new VerbRefusal('The admitted T3 assignment or candidate changed before delivery.');
  }
}

export function deliverAssignedWorkflowTask(path: string, actor: Actor, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  const config = loadConfig(path);
  return deliverWorkflow(config, actor, { command: 'deliver', projectId: config.id, issue: assignment.issue, pr: candidate.pr }, path, { assignment, candidate });
}

async function executeWorkflowDelivery(config: FactoryConfig, actor: Actor, path: string, route: Route, selected: Selected, admitWriter: () => Promise<void>, batch?: BatchRevision) {
  const { assignment, candidate } = selected;
  requireThrottle(config, config.id);
  const settings = readinessForIssue({ ...config.githubReadiness!, delivery: config.delivery, invocationConfigPath: path,
    tasks: config.tasks, priorities: config.priorities, root: config.root, policy: config.policy }, assignment.issue);
  let intent: WorkflowDeliveryIntent | null = null;
  const guard = () => admitWorkflowMerge(path, actor, selected, intent!, batch);
  const forge = githubDelivery({ ...settings, beforeMerge: guard }, candidate.pr);
  requireDeliveryWriter(settings, viewer.parse(github('user')).login);
  const before = forge.pull();
  requireSelectedPull(before, route, candidate);
  if (!before.merged) requireReadyPull(before);
  intent = before.merged
    ? pendingWorkflowDelivery(config, path, selected) ?? await recoverMergedProjectDelivery(config, path, route, selected, settings, before)
    : await planWorkflowDelivery(config, path, route, selected, settings, batch);
  if (!intent) throw new VerbRefusal('GitHub reports a merge without a retained T3 delivery receipt.');
  await admitWriter();
  if (config.workflow?.management && config.delivery.freshness === 'head-contains-base' && !before.merged) {
    throw new VerbRefusal('The configured delivery owner must merge the exact candidate through the project procedure before recording delivery.');
  }
  const finished = mergeAndReadback(forge, before);
  requireSelectedPull(finished, route, candidate);
  const verification = observeDeliveryVerification(settings, candidate.pr, finished, { expectedBase: intent.base, testedMerge: intent.tested });
  if (verification.status !== 'matched') throw new VerbRefusal(verification.warning!);
  await admitWriter();
  closeAndReadback({ issue: forge.issue, close: () => {
    assertManagementRunning(config, path);
    forge.close();
  } });
  await finishWorkflowDelivery(config, path, selected, intent);
  await admitWriter();
  const stop = () => assertManagementRunning(config, path);
  cleanupGithubMerges(settings.repository, undefined, candidate.pr, stop, config.root);
  const branchCleanup = deleteDeliveredBranch(settings.repository, finished.head, stop);
  return { command: 'deliver', alias: roleAlias(config, actor.role), requestId: `deliver-${assignment.issue}-${candidate.pr}-${candidate.head}`,
    head: candidate.head, merged: true, closed: true,
    verification, ...(intent.carryover && { ciCarryover: { ...intent.carryover, targetHead: intent.tested, targetBase: intent.base } }), branchCleanup, next: 'Report the verified merge and issue closure to the coordinator.' };
}

/** Admit the exact candidate before the configured role performs a project merge. */
export async function prepareProjectWorkflowMerge(path: string, actor: Actor, selected: Selected, signal?: AbortSignal): Promise<'merge-required' | 'already-merged'> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'prepareProjectWorkflowMerge', [path, actor, selected], signal);
  const config = loadConfig(path);
  authorizeWorkflowDelivery(config, actor);
  const { assignment, candidate } = selected;
  assertManagementRunning(config, path);
  await requireWorkflowWriter(config, path, assignment.run, 'i247-management');
  const route = implementationRoute(path, assignment.issue);
  const stored = readWorkflowTaskState(config, path, assignment.issue);
  if (!stored?.candidate) throw new VerbRefusal('No recorded delivery candidate.');
  requireAdmittedSelection({ assignment: stored.assignment, candidate: stored.candidate }, selected);
  requireThrottle(config, config.id);
  const settings = readinessForIssue({ ...config.githubReadiness!, delivery: config.delivery, invocationConfigPath: path,
    tasks: config.tasks, priorities: config.priorities, root: config.root, policy: config.policy }, assignment.issue);
  requireDeliveryWriter(settings, viewer.parse(github('user')).login);
  const pull = githubDelivery(settings, candidate.pr).pull();
  requireSelectedPull(pull, route, candidate);
  if (pull.merged) return 'already-merged';
  requireReadyPull(pull);
  const plan = await planWorkflowDelivery(config, path, route, selected, settings);
  admitWorkflowMerge(path, actor, selected, plan);
  return 'merge-required';
}

function requireReadyPull(pull: { merged: boolean; draft: boolean; state: string }) {
  if (pull.merged || pull.draft || pull.state !== 'open') throw new VerbRefusal('Delivery requires an open, ready PR.');
}

function requireSelectedPull(pull: DeliveryPull, route: Route, candidate: WorkflowCandidate) {
  if (pull.head.sha !== candidate.head || pull.head.ref !== route.branch || pull.base.ref !== route.base
    || repositoryAlias(pull.head.repo.full_name).toLowerCase() !== repositoryAlias(candidate.repository).toLowerCase()) {
    throw new VerbRefusal('The live GitHub PR differs from the recorded T3 delivery candidate.');
  }
}

async function planWorkflowDelivery(config: FactoryConfig, path: string, route: Route, selected: Selected, settings: Settings, batch?: BatchRevision) {
  const { assignment, candidate } = selected;
  requireDeliveryTaskFields(config, assignment.issue);
  requireWorkflowScope(settings, candidate.pr);
  if (batch) {
    await checkWorkflowBatchApprovals(path, assignment, candidate, batch.approval);
    return rememberWorkflowDelivery(config, path, selected, route.base, batch.revision, batch.evidence);
  }
  const { ci } = await checkWorkflowDeliveryAdmission(path, assignment, candidate);
  if (!ci.base || !ci.tested) throw new VerbRefusal('Delivery requires the exact base and tested commit.');
  return rememberWorkflowDelivery(config, path, selected, route.base, { base: ci.base, tested: ci.tested }, undefined, ci.carryover);
}

const mergedParents = z.object({ parents: z.array(z.object({ sha: commitShaSchema })).nonempty() });

async function recoverMergedProjectDelivery(config: FactoryConfig, path: string, route: Route, selected: Selected, settings: Settings, pull: DeliveryPull) {
  if (!config.workflow?.management || config.delivery.freshness !== 'head-contains-base' || !pull.mergeCommit) return null;
  const observed = mergedParents.parse(github(`repos/${selected.candidate.repository}/commits/${pull.mergeCommit}`));
  const revision = { base: observed.parents[0].sha, tested: selected.candidate.head };
  if (baseBehind(selected.candidate, { head: { sha: revision.tested }, base: { sha: revision.base } }, true) !== 0) return null;
  const current = observeExactHeadCi(config, revision.tested);
  const carried = current.status === 'no-run' ? observeCleanBaseCi(config, path, selected.assignment, selected.candidate, revision.base) : null;
  if (current.status !== 'success' && !carried) throw new VerbRefusal('Recording the merged PR requires successful CI for its exact head or a proven clean base merge.');
  requireWorkflowScope(settings, selected.candidate.pr);
  requireDeliveryTaskFields(config, selected.assignment.issue);
  requireMergedWorkflowScope(config, selected.assignment);
  await verifyRecordedDeliveryApprovals(path, selected.assignment, selected.candidate, revision);
  const verification = observeDeliveryVerification(settings, selected.candidate.pr, pull, {
    expectedBase: revision.base, testedMerge: revision.tested,
  });
  if (verification.status !== 'matched') throw new VerbRefusal(verification.warning!);
  return rememberWorkflowDelivery(config, path, selected, route.base, revision, undefined, carried?.carryover);
}

function admitWorkflowMerge(path: string, actor: Actor, { assignment, candidate }: Selected, intent: WorkflowDeliveryIntent, batch?: BatchRevision) {
  const current = loadConfig(path);
  authorizeWorkflowDelivery(current, actor);
  if (batch && batch.size > workflowBatchLimit(current)) throw new VerbRefusal('The retained batch exceeds the current delivery limit.');
  const route = implementationRoute(path, assignment.issue);
  const raw = github(`repos/${route.repository}/pulls/${candidate.pr}`);
  requireReadyPull(deliveryPullResponse.parse(raw));
  const ref = verifyWorkflowPull(route, assignment.issue, candidate, raw);
  if (ref !== intent.base_ref || !matchesDeliveryRevision(candidate, intent, current.delivery.freshness, Boolean(batch))) {
    throw new VerbRefusal('The exact GitHub delivery tuple changed before merge.');
  }
  const selected = readWorkflowTaskState(current, path, assignment.issue);
  if (selected?.assignment.run !== assignment.run || selected.assignment.requirements !== assignment.requirements
    || selected.candidate?.head !== candidate.head || selected.candidate.pr !== candidate.pr
    || selected.candidate.repository !== candidate.repository) throw new VerbRefusal('The T3 delivery assignment or candidate changed.');
  assertManagementRunning(current, path);
}

function matchesDeliveryRevision(candidate: WorkflowCandidate, intent: WorkflowDeliveryIntent, freshness: FactoryConfig['delivery']['freshness'], batch: boolean) {
  const root = `repos/${candidate.repository}`;
  if (batch) return observeBaseBranch(root, intent.base_ref) === intent.base;
  if (freshness === 'head-contains-base') {
    return intent.tested === candidate.head && observeBaseBranch(root, intent.base_ref) === intent.base
      && baseBehind(candidate, { head: { sha: candidate.head }, base: { sha: intent.base } }, true) === 0;
  }
  const observed = observeMergeResult(root, requestSchema.parse({ pr: String(candidate.pr), sha: candidate.head, mode: 'merge-result' }));
  return observed?.ref === intent.base_ref && observed.base === intent.base && observed.merge === intent.tested;
}

export async function attemptAcceptedWorkflowDelivery(path: string, actor: Actor, selected: Selected,
  accepted: { base: string; tested: string }, signal?: AbortSignal): Promise<{ status: 'delivered' | 'refused' | 'stale' | 'blocked' | 'correction'; reason: string | null }> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'attemptAcceptedWorkflowDelivery', [path, actor, selected, accepted], signal);
  const { assignment, candidate } = selected;
  try {
    await deliverAssignedWorkflowTask(path, actor, assignment, candidate);
    return { status: 'delivered', reason: null };
  } catch (error) {
    const config = loadConfig(path);
    assertManagementRunning(config, path);
    authorizeWorkflowDelivery(config, actor);
    const reason = error instanceof Error ? error.message : String(error);
    // An already merged PR uses the existing receipt recovery, even if the base has advanced.
    return classifyDeliveryRefusal(path, assignment, candidate, accepted, config, reason);
  }
}

function classifyDeliveryRefusal(path: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate,
  accepted: { base: string; tested: string }, config: FactoryConfig, reason: string) {
  const blocked = { status: 'blocked', reason } as const;
  const stale = { status: 'stale', reason } as const;
  try {
    const root = `repos/${candidate.repository}`;
    const pull = github(`${root}/pulls/${candidate.pr}`);
    const observedPull = deliveryPullResponse.parse(pull);
    if (observedPull.merged) return blocked;
    const route = implementationRoute(path, assignment.issue);
    if (observedPull.state === 'closed' && observedPull.number === candidate.pr) {
      requireSelectedPull(observedPull, route, candidate);
      return { status: 'refused', reason: 'The accepted pull request was closed without merging.' } as const;
    }
    const ref = verifyWorkflowPull(route, assignment.issue, candidate, pull);
    if (config.workflow?.management && unmergeablePull.safeParse(pull).success) {
      return { status: 'correction', reason: `Resolve the confirmed PR conflicts against origin/${ref}, then push a new head. ${reason}` } as const;
    }
    if (observeBaseBranch(root, ref) !== accepted.base) return stale;
    if (config.delivery.freshness === 'head-contains-base') return blocked;
    const observed = observeMergeResult(root, requestSchema.parse({ pr: String(candidate.pr), sha: candidate.head, mode: 'merge-result' }));
    return observed?.merge && observed.merge !== accepted.tested ? stale : blocked;
  } catch {
    return blocked;
  }
}
