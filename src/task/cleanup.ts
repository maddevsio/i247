import { issueProtocolState } from '../publication/github-issue-records.js';
import { githubNumberSchema } from '../model/github-number.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { lstatSync, realpathSync, rmSync } from 'node:fs';
import { z } from 'zod';
import { makeDirectoriesWritable } from './cleanup-permissions.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { github, readinessForIssue } from '../pr/observation.js';
import { taskCheckout } from './checkout.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const localBranchPrefix = 'refs/heads/';

const cleanupIssue = z.object({ number: githubNumberSchema, state: z.string(), body: z.string(), html_url: z.string() });
const cleanupPull = z.object({ number: githubNumberSchema, merged: z.boolean(), head: z.object({ sha: commitShaSchema }) });

/** Cleanup uses an ownership-bound checkout receipt and an explicitly retryable plan. */
export function cleanupTask(config: FactoryConfig, actor: Actor, projectId: string, issue: number, checkout?: string) {
  const candidate = cleanupCandidate(config, actor, projectId, issue);
  const owned = ownedCleanupCheckout(candidate, actor, issue, checkout);
  const { record, assignment } = owned;
  const branchEvidence = record.branch === null ? '; original reviewer branch ownership is unverified in the checkout receipt' : '';
  const nothing = () => ({ command: 'task-cleanup', requestId: `cleanup-${issue}`, alias: assignment.owner, removed: [], next: `nothing to remove${branchEvidence}; finish` });
  if (record.plan?.done) return nothing();
  const target = observeCleanupTarget(owned, candidate);
  const local = verifyPreservedWork(owned, candidate, target);
  const removed = removeOwnedCheckout(owned, candidate, local);
  return { command: 'task-cleanup', requestId: `cleanup-${issue}`, alias: assignment.owner, removed, next: `Removed ${removed.join(' and ')}${branchEvidence}; finish` };
}

function cleanupCandidate(config: FactoryConfig, actor: Actor, projectId: string, issue: number) {
  authorize(config, actor, Object.hasOwn(config.roles, actor.role) && config.roles[actor.role].permissions.includes('work.submit') ? 'work.submit' : 'github.decision');
  const contract = (config.id === projectId) ? config.githubReadiness : undefined;
  if (!contract) throw new VerbRefusal('Project has no GitHub readiness contract');
  const settings = readinessForIssue(contract, issue);
  const task = cleanupIssue.parse(github(`repos/${settings.repository}/issues/${issue}`));
  requireGithubIdentity('issue number', task.number, issue);
  const state = issueProtocolState(settings, task);
  if (!state) throw new VerbRefusal('Cleanup requires your own task assignment');
  const assignments = [state.assignment, ...state.decisionAssignments].reverse()
    .filter(a => a !== null)
    .filter(a => a.role === actor.role && a.sessionId === actor.sessionId)
    .sort((left, right) => Number(right.active) - Number(left.active));
  if (!assignments.length) throw new VerbRefusal('Cleanup requires your own task assignment');
  const pr = state.requests.findLast(r => r.publication?.status === 'published')?.publication?.pr;
  if (task.state !== 'closed' || !pr) throw new VerbRefusal('Cleanup requires merged PR and closed issue');
  const pull = cleanupPull.parse(github(`repos/${settings.repository}/pulls/${pr}`));
  requireGithubIdentity('pull request number', pull.number, pr);
  if (!pull.merged) throw new VerbRefusal('Cleanup requires merged PR and closed issue');
  return { settings, assignments, pr, pull };
}

function ownedCleanupCheckout(candidate: ReturnType<typeof cleanupCandidate>, actor: Actor, issue: number, checkout?: string) {
  for (const assignment of candidate.assignments) {
    const context = taskCheckout({ repository: candidate.settings.repository, issue, assignmentId: assignment.id, ...actor }, checkout);
    if (context.record) return verifyCleanupCheckout(context, context.record, assignment);
  }
  throw new VerbRefusal('No owned checkout binding; record it through your own task-start, task-impl or decision verb before delivery');
}

function verifyCleanupCheckout(context: ReturnType<typeof taskCheckout>, record: NonNullable<typeof context.record>, assignment: ReturnType<typeof cleanupCandidate>['assignments'][number]) {
  const list = context.trees();
  const main = list[0].path;
  if (record.path === main || record.branch === list[0].branch) throw new VerbRefusal('Cleanup cannot remove the main checkout or branch');
  if (context.cwd !== record.path && !(record.plan && context.cwd === main)) throw new VerbRefusal('Caller checkout does not match the task/session binding');
  return { context, record, list, main, assignment };
}
type OwnedCleanup = ReturnType<typeof ownedCleanupCheckout>;
type CleanupCandidate = ReturnType<typeof cleanupCandidate>;

function observeCleanupTarget(owned: OwnedCleanup, candidate: CleanupCandidate) {
  const { record, list, context } = owned;
  const { pr, pull } = candidate;
  if (record.plan && (record.plan.pr !== pr || record.plan.head !== pull.head.sha)) throw new VerbRefusal('Delivered candidate differs from cleanup plan');
  const target = list.find(w => w.path === record.path);
  if (record.branch && list.some(w => w.path !== record.path && w.branch === record.branch)) throw new VerbRefusal('Branch is in use by another worktree');
  if (!target && !record.plan) throw new VerbRefusal('Bound worktree missing without a resumable removal');
  if (target) {
    try { if (context.fingerprint(target.path) !== record.token) throw new Error('reused path'); }
    catch { throw new VerbRefusal('Bound worktree directory was replaced or is unavailable; cleanup refused'); }
  }
  return target;
}

function verifyPreservedWork(owned: OwnedCleanup, candidate: CleanupCandidate, target: ReturnType<typeof observeCleanupTarget>) {
  const { context, record } = owned;
  const { git } = context;
  const { pull } = candidate;
  const refs = () => record.branch ? git('for-each-ref', '--format=%(objectname)', record.branch) : '';
  const sha = record.plan?.sha ?? target!.sha;
  if ((target && ((target.branch ?? null) !== record.branch || target.sha !== sha)) || (refs() && refs() !== sha)) throw new VerbRefusal('Bound worktree or branch changed; cleanup refused');
  if (target && git('-C', target.path, 'status', '--porcelain', '--untracked-files=all')) throw new VerbRefusal('Worktree dirty; cleanup refused');
  try {
    if (git('rev-list', '--count', `${pull.head.sha}..${sha}`) !== '0') throw new Error('unique commits');
  } catch { throw new VerbRefusal('Local commits are not proven preserved in the exact merged PR head; cleanup refused'); }
  return { refs, sha, target };
}

function removeOwnedCheckout(owned: OwnedCleanup, candidate: CleanupCandidate, local: ReturnType<typeof verifyPreservedWork>) {
  const { context, record, main } = owned;
  const { git } = context;
  const { pr, pull } = candidate;
  const { refs, sha } = local;
  if (!record.plan) {
    record.plan = { sha, head: pull.head.sha, pr, done: false };
    context.save(record); // Durable intent precedes either destructive Git operation.
  }
  const removed: string[] = [];
  if (removeWorktree(owned, local)) removed.push(record.path);
  if (context.trees().some(w => w.path === record.path || (record.branch && w.branch === record.branch))) throw new VerbRefusal('Worktree removal readback failed; retry cleanup');
  const remaining = refs();
  if (remaining) {
    if (remaining !== sha) throw new VerbRefusal('Local branch changed after removal; cleanup refused');
    git('-C', main, 'branch', '-D', '--', record.branch!.slice(localBranchPrefix.length));
    if (refs()) throw new Error('Branch deletion readback failed; retry task-cleanup');
    removed.push(record.branch!.slice(localBranchPrefix.length));
  }
  record.plan.done = true;
  context.save(record);
  return removed;
}

function removeWorktree(owned: OwnedCleanup, local: ReturnType<typeof verifyPreservedWork>) {
  const { context, main } = owned;
  if (!local.target) return recoverRemainder(owned, local);
  try {
    context.git('-C', main, 'worktree', 'remove', '--', local.target.path);
  } catch (error) {
    if (!recoverRemainder(owned, local)) throw error;
  }
  return true;
}

function recoverRemainder({ context, record }: OwnedCleanup, { refs, sha }: ReturnType<typeof verifyPreservedWork>) {
  const { path, branch } = record;
  // Git can drop the registration before it finishes deleting the checkout.
  const directory = lstatSync(path, { throwIfNoEntry: false });
  if (!directory) return false;
  const trees = context.trees();
  if (trees.some(tree => tree.path === path)) return false;
  if (branch && trees.some(tree => tree.branch === branch)) throw new VerbRefusal('Branch is in use by another worktree');
  const remaining = refs();
  if (remaining && remaining !== sha) throw new VerbRefusal('Local branch changed after removal; cleanup refused');
  try {
    if (!directory.isDirectory() || realpathSync(path) !== path || context.fingerprint(path) !== record.token) throw new Error('reused path');
  } catch {
    throw new VerbRefusal('Bound worktree directory was replaced or is unavailable; cleanup refused');
  }
  makeDirectoriesWritable(path);
  rmSync(path, { recursive: true });
  if (lstatSync(path, { throwIfNoEntry: false })) throw new VerbRefusal('Worktree removal readback failed; retry cleanup');
  return true;
}
