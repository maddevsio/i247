import { authorize, type Actor } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { observeBaseBranch } from '../ci/ci-merge-result.js';
import { batchCi } from '../ci/ci-batch.js';
import { GithubRateLimit } from '../github/github-process.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { baseBehind, github } from '../pr/pr-observation.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { checkWorkflowDeliveryAdmission } from '../publication/workflow-decisions.js';
import { workflowTaskParent } from '../runtime/management-queue-scope.js';
import { assertManagementRunning } from '../runtime/management-state.js';
import { implementationRoute, verifyWorkflowPull } from '../task/workflow-implementation.js';
import { requireWorkflowWriter } from '../task/writer-release.js';
import { composeBatch, publishBatch, removeBatch, type BatchContext } from './delivery-batch-candidate.js';
import { deliveryPullResponse } from './delivery-pull-schema.js';
import { batchReady, readBatchPlan, registerBatchReady, saveBatchPlan, workflowBatchLimit, type BatchPlan, type BatchReady } from './workflow-batch-state.js';
import { BatchPushUncertain } from './workflow-batch-merge.js';
import { pendingWorkflowDelivery } from './workflow-delivery-state.js';
import { attemptAcceptedWorkflowDelivery, deliverWorkflow } from './workflow-delivery.js';

const minimumBatchSize = 2;

export async function stageAcceptedWorkflowDelivery(path: string, actor: Actor, selected: BatchReady): Promise<boolean> {
  const config = loadConfig(path);
  if (workflowBatchLimit(config) < minimumBatchSize) return false;
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'delivery.execute');
  await requireWorkflowWriter(config, path, selected.assignment.run, 'i247-management');
  await registerBatchReady(config, path, selected);
  return true;
}

export async function deliverAcceptedWorkflowBatch(path: string, actor: Actor, selected: BatchReady): ReturnType<typeof attemptAcceptedWorkflowDelivery> {
  const config = loadConfig(path);
  const contract = config.githubReadiness;
  if (!contract) throw new VerbRefusal('T3 batch delivery requires the configured GitHub repository.');
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'delivery.execute');
  await requireWorkflowWriter(config, path, selected.assignment.run, 'i247-management');
  const context = { config, project: config, projectId: config.id, root: `repos/${contract.repository}`,
    settings: { ...contract, delivery: config.delivery } };
  const delivered = await withIssueWriter(contract.repository, 0, () => deliverReady(context, path, actor, selected));
  return delivered ? { status: 'delivered', reason: null } : attemptAcceptedWorkflowDelivery(path, actor, selected, selected.approval);
}

async function deliverReady(context: BatchContext, path: string, actor: Actor, requested: BatchReady) {
  const { config } = context;
  assertManagementRunning(config, path);
  const { parent } = workflowTaskParent(requested.assignment.run);
  const limit = workflowBatchLimit(config);
  let plan = readBatchPlan(config, path, parent);
  if (!plan) {
    if (pendingWorkflowDelivery(config, path, requested)?.completed) return true;
    if (limit < minimumBatchSize) return false;
    plan = await planDelivery(context, path, parent, limit);
    if (!plan) return false;
    await saveBatchPlan(config, path, parent, plan);
  }
  const stop = () => assertManagementRunning(config, path);
  if (plan.batch.members.length > limit) await deliverPlan(context, path, actor, plan, null);
  else if (plan.selected.some(selected => !pendingWorkflowDelivery(config, path, selected)?.completed)) {
    publishBatch(context, plan.batch, stop);
    const ci = await batchCi(context, plan.batch, undefined, undefined, stop);
    if (!['success', 'failure', 'cancelled'].includes(ci.status)) throw new VerbRefusal(`Batch CI ${ci.status}: ${ci.reason}`);
    if (ci.status === 'success') {
      if (!ci.run || ci.tested_sha !== plan.batch.merge) throw new VerbRefusal('Successful CI does not identify the retained batch candidate.');
      await deliverPlan(context, path, actor, plan, ci.run.html_url);
    }
  }
  removeBatch(context, plan.batch, stop);
  await saveBatchPlan(config, path, parent, null);
  return pendingWorkflowDelivery(config, path, requested)?.completed === 1;
}

async function planDelivery(context: BatchContext, path: string, parent: string, limit: number) {
  const ready = batchReady(context.config, path, parent);
  const observed = new Map<number, BatchReady & { baseRef: string }>();
  for (const selected of ready) {
    if (observed.size === limit) break;
    const { assignment, candidate, approval } = selected;
    if (observed.has(candidate.pr) || candidate.repository.toLowerCase() !== context.settings.repository.toLowerCase()) continue;
    try {
      const { ci } = await checkWorkflowDeliveryAdmission(path, assignment, candidate);
      if (ci.base !== approval.base || ci.tested !== approval.tested) continue;
      const route = implementationRoute(path, assignment.issue);
      const raw = pullWithBody(context, candidate.pr);
      const pull = deliveryPullResponse.parse(raw);
      if (pull.merged || pull.draft || pull.state !== 'open') continue;
      const baseRef = verifyWorkflowPull(route, assignment.issue, candidate, raw);
      observed.set(candidate.pr, { ...selected, baseRef });
    } catch (error) {
      if (!(error instanceof VerbRefusal)) throw error;
    }
  }
  if (observed.size < minimumBatchSize) return null;
  const items = [...observed.values()].map(({ assignment, candidate }) => ({
    issue: assignment.issue, pr: candidate.pr, sha: candidate.head, at: '', priority: 0,
  }));
  const batch = composeBatch(context, items, (_item, error) => { if (!(error instanceof VerbRefusal)) throw error; }, item => {
    const { approval, baseRef, candidate } = observed.get(item.pr)!;
    return { base: approval.base, baseRef, head: candidate.head };
  });
  if (!batch || batch.members.length < minimumBatchSize) return null;
  return { batch, selected: batch.members.map(member => observed.get(member.pr)!) };
}

function pullWithBody(context: BatchContext, pr: number) {
  return github(`${context.root}/pulls/${pr}`);
}

async function deliverPlan(context: BatchContext, path: string, actor: Actor, plan: BatchPlan, run: string | null) {
  let base = plan.batch.base;
  for (const [index, member] of plan.batch.members.entries()) {
    const selected = plan.selected[index];
    assertManagementRunning(context.config, path);
    const pull = deliveryPullResponse.parse(pullWithBody(context, member.pr));
    const receipt = pendingWorkflowDelivery(context.config, path, selected);
    if (receipt?.completed) {
      if (!pull.merged || pull.head.sha !== member.head || !pull.merge_commit_sha) throw new VerbRefusal('Completed batch member no longer matches its receipt.');
      base = pull.merge_commit_sha;
      continue;
    }
    if (!pull.merged && !batchBaseUnchanged(context, member, base, receipt?.tested === member.merge, run !== null)) return;
    const batchRun = run ?? receipt?.batch_run;
    if (!batchRun) return;
    try {
      const result = await deliverWorkflow(context.config, actor,
        { command: 'deliver', projectId: context.projectId, issue: member.issue, pr: member.pr }, path, selected,
        { size: plan.batch.members.length, revision: { base, tested: member.merge }, approval: selected.approval, evidence: { candidate: plan.batch.merge, run: batchRun } });
      base = result.verification.mergeCommit!;
    } catch (error) {
      reconcileFailedBatchWrite(error, context, path, member, base, pull.merged);
      return;
    }
  }
}

function reconcileFailedBatchWrite(error: unknown, context: BatchContext, path: string, member: BatchPlan['batch']['members'][number], base: string, wasMerged: boolean) {
  if (wasMerged || error instanceof GithubRateLimit || error instanceof BatchPushUncertain) throw error;
  assertManagementRunning(context.config, path);
  // A merge with incomplete readback must finish against its retained prefix.
  if (deliveryPullResponse.parse(pullWithBody(context, member.pr)).merged) throw error;
  batchBaseUnchanged(context, member, base, true);
}

function batchBaseUnchanged(context: BatchContext, member: BatchPlan['batch']['members'][number], base: string, attempted: boolean, allowNew = true) {
  const current = observeBaseBranch(context.root, member.baseRef);
  if (current === base) return allowNew;
  if (attempted && (current === member.merge || baseBehind(context.settings, { head: { sha: current }, base: { sha: member.merge } }, true) === 0)) {
    throw new VerbRefusal('Tested batch prefix landed; waiting for GitHub PR merge readback.');
  }
  return false;
}
