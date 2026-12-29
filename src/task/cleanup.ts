import { deleteOwnedBranch } from './cleanup-ref.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import type { BodyState } from '../publication/github-body.js';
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
import { observeUnpublishedBase, verifyUnpublishedRemainder } from './cleanup-without-pr.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const localBranchPrefix = 'refs/heads/';

const cleanupIssue = z.object({ number: githubNumberSchema, state: z.string(), state_reason: z.string().nullish(), body: z.string(), html_url: z.string() });
const cleanupPull = z.object({ number: githubNumberSchema, merged: z.boolean(), head: z.object({ sha: commitShaSchema }) });

/** Cleanup uses an ownership-bound checkout receipt and an explicitly retryable plan. */
export function cleanupTask(config: FactoryConfig, actor: Actor, projectId: string, issue: number, checkout?: string) {
  const observe = () => cleanupCandidate(config, actor, projectId, issue);
  const candidate = observe();
  if (candidate.kind === 'merged') return executeCleanup(candidate, actor, issue, checkout);
  return withIssueWriter(candidate.settings.repository, issue, () => {
    const current = requireUnpublished(observe(), candidate.assignments[0].id);
    return executeCleanup(current, actor, issue, checkout, () => requireUnpublished(observe(), current.assignments[0].id));
  });
}

function requireUnpublished(candidate: CleanupCandidate, assignmentId: string) {
  if (candidate.kind !== 'no-pr' || candidate.assignments[0].id !== assignmentId) throw new VerbRefusal('Released assignment or publication changed; cleanup refused');
  return candidate;
}

function executeCleanup(candidate: CleanupCandidate, actor: Actor, issue: number, checkout?: string, observe?: () => ReturnType<typeof requireUnpublished>) {
  const owned = ownedCleanupCheckout(candidate, actor, issue, checkout);
  const { record, assignment } = owned;
  const branchEvidence = record.branch === null ? '; original reviewer branch ownership is unverified in the checkout receipt' : '';
  const nothing = () => ({ command: 'task-cleanup', requestId: `cleanup-${issue}`, alias: assignment.owner, removed: [], next: `nothing to remove${branchEvidence}; finish` });
  if (record.plan?.done) return nothing();
  const local = verifyPreservedWork(owned, candidate);
  const removed = removeOwnedCheckout(owned, local, observe ? () => verifyPreservedWork(owned, observe()) : undefined);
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
    .filter(a => assignmentMatches(a, actor))
    .sort((left, right) => Number(right.active) - Number(left.active));
  if (!assignments.length) throw new VerbRefusal('Cleanup requires your own task assignment');
  if (task.state !== 'closed') throw new VerbRefusal('Cleanup requires merged PR and closed issue');
  const pr = state.requests.findLast(r => r.publication?.status === 'published')?.publication?.pr;
  if (!pr) {
    authorize(config, actor, 'work.submit');
    return { settings, assignments: [releasedAssignment(task.state_reason, state, actor)], kind: 'no-pr' as const };
  }
  const pull = cleanupPull.parse(github(`repos/${settings.repository}/pulls/${pr}`));
  requireGithubIdentity('pull request number', pull.number, pr);
  if (!pull.merged) throw new VerbRefusal('Cleanup requires merged PR and closed issue');
  return { settings, assignments, pr, pull, kind: 'merged' as const };
}

function releasedAssignment(reason: string | null | undefined, state: BodyState, actor: Actor) {
  if (reason !== 'not_planned') throw new VerbRefusal('Cleanup requires merged PR and closed issue, or an issue closed as not planned');
  if (state.requests.some(request => request.publication || request.command?.pr)) throw new VerbRefusal('Pending or ambiguous PR publication; cleanup refused');
  const assignment = state.assignment;
  if (!assignment || assignment.active || !assignmentMatches(assignment, actor) || !state.assignmentHistory?.some(entry => entry.assignment.id === assignment.id && entry.assignment.workCycle === assignment.workCycle)) {
    throw new VerbRefusal('Cleanup without a PR requires your released implementer assignment');
  }
  return assignment;
}

function assignmentMatches(assignment: Actor, actor: Actor) {
  return assignment.role === actor.role && assignment.sessionId === actor.sessionId;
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
  return { context, record, main, assignment, list };
}
type OwnedCleanup = ReturnType<typeof ownedCleanupCheckout>;
type CleanupCandidate = ReturnType<typeof cleanupCandidate>;

function observeCleanupTarget({ record, context }: OwnedCleanup, list: OwnedCleanup['list']) {
  const target = list.find(w => w.path === record.path);
  if (record.branch && list.some(w => w.path !== record.path && w.branch === record.branch)) throw new VerbRefusal('Branch is in use by another worktree');
  if (!target && !record.plan) throw new VerbRefusal('Bound worktree missing without a resumable removal');
  if (target) {
    try { if (context.fingerprint(target.path) !== record.token) throw new Error('reused path'); }
    catch { throw new VerbRefusal('Bound worktree directory was replaced or is unavailable; cleanup refused'); }
  }
  return target;
}

function verifyPreservedWork(owned: OwnedCleanup, candidate: CleanupCandidate) {
  const { context, record } = owned;
  const prior = record.plan;
  if (candidate.kind === 'no-pr') {
    const target = observeCleanupTarget(owned, context.trees());
    return verifyUnpublished(owned, candidate.settings, prior?.sha ?? target!.sha);
  }
  const { pr, pull } = candidate;
  if (prior && (!('pr' in prior) || prior.pr !== pr || prior.head !== pull.head.sha)) throw new VerbRefusal('Delivered candidate differs from cleanup plan');
  const target = observeCleanupTarget(owned, owned.list);
  const sha = prior?.sha ?? target!.sha;
  const refs = () => record.branch ? context.git('for-each-ref', '--format=%(objectname)', record.branch) : '';
  if (!matchesWorktreeTip(target, record.branch, sha) || (refs() && refs() !== sha)) throw new VerbRefusal('Bound worktree or branch changed; cleanup refused');
  requireClean(context, target, []);
  try {
    if (context.git('rev-list', '--count', `${pull.head.sha}..${sha}`) !== '0') throw new Error('unique commits');
  } catch { throw new VerbRefusal('Local commits are not proven preserved in the exact merged PR head; cleanup refused'); }
  return { refs, sha, target, plan: { sha, head: pull.head.sha, pr, done: false } };
}

function verifyUnpublished(owned: OwnedCleanup, settings: CleanupCandidate['settings'], sha: string) {
  const { context, record } = owned;
  const branch = record.branch;
  if (!branch) throw new VerbRefusal('Cleanup without a PR requires an owned local branch');
  const prior = record.plan;
  const plan = observeUnpublishedBase(settings, context, branch, sha);
  if (prior && (!('kind' in prior) || prior.baseRef !== plan.baseRef || prior.baseSha !== plan.baseSha)) throw new VerbRefusal('Live delivery base differs from cleanup plan');
  if (context.reservations(record.path, branch).length) throw new VerbRefusal('Checkout or branch is bound to another task/session');
  const target = observeCleanupTarget(owned, context.trees());
  requireRemovableDirectory(context, record, target);
  const refs = () => localUnpublishedRef(context, branch);
  const ref = refs();
  if (target && (!ref || realpathSync(record.path) !== record.path)) throw new VerbRefusal('Bound worktree directory or local branch changed; cleanup refused');
  if (!matchesWorktreeTip(target, branch, sha) || (ref && ref !== sha)) throw new VerbRefusal('Bound worktree or branch changed; cleanup refused');
  requireClean(context, target, ['--ignored=matching']);
  return { refs, sha, target, plan };
}

function matchesWorktreeTip(target: ReturnType<typeof observeCleanupTarget>, branch: string | null, sha: string) {
  return !target || ((target.branch ?? null) === branch && target.sha === sha);
}

function requireRemovableDirectory(context: OwnedCleanup['context'], record: OwnedCleanup['record'], target: ReturnType<typeof observeCleanupTarget>) {
  if (target?.locked) throw new VerbRefusal('Bound worktree is locked; cleanup refused');
  if (!target && lstatSync(record.path, { throwIfNoEntry: false })) requireOriginalDirectory(context, record);
}

function localUnpublishedRef(context: OwnedCleanup['context'], branch: string) {
  const rows = context.git('for-each-ref', '--format=%(refname)%09%(objectname)%09%(symref)', branch);
  const row = rows.split('\n').find(line => line.startsWith(branch + '\t'));
  if (!row) return '';
  const [, sha, symbolic] = row.split('\t');
  if (symbolic) throw new VerbRefusal('Bound local branch became symbolic; cleanup refused');
  return sha;
}

function requireClean(context: OwnedCleanup['context'], target: ReturnType<typeof observeCleanupTarget>, flags: string[]) {
  if (target && context.git('-C', target.path, 'status', '--porcelain', '--untracked-files=all', ...flags)) throw new VerbRefusal('Worktree dirty; cleanup refused');
}

function removeOwnedCheckout(owned: OwnedCleanup, local: ReturnType<typeof verifyPreservedWork>, recheck?: () => ReturnType<typeof verifyPreservedWork>) {
  const { context, record, main } = owned;
  const { git } = context;
  const { refs, sha } = local;
  if (!record.plan) {
    record.plan = local.plan;
    context.save(record); // Durable intent precedes either destructive Git operation.
  }
  const removed: string[] = [];
  if (removeWorktree(owned, recheck ? recheck() : local)) removed.push(record.path);
  if (context.trees().some(w => w.path === record.path || (record.branch && w.branch === record.branch))) throw new VerbRefusal('Worktree removal readback failed; retry cleanup');
  if (recheck) recheck();
  const remaining = refs();
  if (remaining) {
    if (remaining !== sha) throw new VerbRefusal('Local branch changed after removal; cleanup refused');
    const branch = record.branch!;
    if (recheck) deleteOwnedBranch(main, branch, sha);
    else git('-C', main, 'branch', '-D', '--', branch.slice(localBranchPrefix.length));
    if (refs()) throw new Error('Branch deletion readback failed; retry task-cleanup');
    removed.push(branch.slice(localBranchPrefix.length));
  }
  record.plan.done = true;
  context.save(record);
  return removed;
}

function removeWorktree(owned: OwnedCleanup, local: ReturnType<typeof verifyPreservedWork>) {
  const { context, main } = owned;
  if ('kind' in local.plan) {
    if (!local.target) return recoverRemainder(owned, local);
    context.git('-C', main, 'worktree', 'remove', '--', local.target.path);
    if (lstatSync(local.target.path, { throwIfNoEntry: false })) throw new VerbRefusal('Worktree removal readback failed; retry cleanup');
    return true;
  }
  if (!local.target) return recoverRemainder(owned, local);
  try {
    context.git('-C', main, 'worktree', 'remove', '--', local.target.path);
  } catch (error) {
    if (!recoverRemainder(owned, local)) throw error;
  }
  return true;
}

function recoverRemainder({ context, record }: OwnedCleanup, { refs, sha, plan }: ReturnType<typeof verifyPreservedWork>) {
  const { path, branch } = record;
  // Git can drop the registration before it finishes deleting the checkout.
  const directory = lstatSync(path, { throwIfNoEntry: false });
  if (!directory) return false;
  const trees = context.trees();
  if (trees.some(tree => tree.path === path)) return false;
  if (branch && trees.some(tree => tree.branch === branch)) throw new VerbRefusal('Branch is in use by another worktree');
  const remaining = refs();
  if (remaining && remaining !== sha) throw new VerbRefusal('Local branch changed after removal; cleanup refused');
  requireOriginalDirectory(context, record);
  if ('kind' in plan) verifyUnpublishedRemainder(context.common, path, sha);
  makeDirectoriesWritable(path);
  rmSync(path, { recursive: true });
  if (lstatSync(path, { throwIfNoEntry: false })) throw new VerbRefusal('Worktree removal readback failed; retry cleanup');
  return true;
}

function requireOriginalDirectory(context: OwnedCleanup['context'], { path, token }: OwnedCleanup['record']) {
  try {
    if (!lstatSync(path).isDirectory() || realpathSync(path) !== path || context.fingerprint(path) !== token) throw new Error('reused path');
  } catch {
    throw new VerbRefusal('Bound worktree directory was replaced or is unavailable; cleanup refused');
  }
}
