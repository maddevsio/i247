import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { authorize, type Actor } from './authorization.js';
import type { FactoryConfig } from './config.js';
import { readBodyState } from './github-body.js';
import { github, readinessForIssue } from './pr-observation.js';
import { VerbRefusal } from './verb-refusal.js';

/** Trusted startup cwd selects only the caller's checkout; no payload accepts paths or branches. */
export function cleanupTask(config: FactoryConfig, actor: Actor, projectId: string, issue: number) {
  authorize(config, actor, actor.role === 'implementer' ? 'work.submit' : actor.role === 'reviewer' ? 'review.record' : 'acceptance.record');
  const contract = Object.hasOwn(config.projects, projectId) ? config.projects[projectId].githubReadiness : undefined;
  if (!contract) throw new VerbRefusal('Project has no GitHub BODY contract');
  const settings = readinessForIssue(contract, issue);
  const task = z.object({ number: z.literal(issue), state: z.string(), body: z.string(), html_url: z.string() }).parse(github(`repos/${settings.repository}/issues/${issue}`));
  const state = readBodyState(task.body, task.html_url);
  const owned = [state?.assignment, ...state?.decisionAssignments ?? []].some(a => a?.role === actor.role && a.sessionId === actor.sessionId);
  if (!owned) throw new VerbRefusal('Cleanup requires your own task assignment');
  const pr = state!.requests.findLast(r => r.publication?.status === 'published')?.publication?.pr;
  if (task.state !== 'closed' || !pr) throw new VerbRefusal('Cleanup requires merged PR and closed issue');
  const pull = z.object({ number: z.literal(pr), merged: z.boolean() }).parse(github(`repos/${settings.repository}/pulls/${pr}`));
  if (!pull.merged) throw new VerbRefusal('Cleanup requires merged PR and closed issue');
  const requestId = `cleanup-${issue}`;
  const nothing = () => ({ command: 'task-cleanup', requestId, alias: actor.role, removed: [], next: 'nothing to remove; finish' });
  let gitRoot: string;
  try { gitRoot = realpathSync(process.cwd()); } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return nothing();
    throw error;
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: gitRoot, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const cwd = gitRoot;
  const common = realpathSync(resolve(git('rev-parse', '--git-common-dir')));
  gitRoot = common;
  const remote = git('remote', 'get-url', 'origin');
  if (![ `https://github.com/${settings.repository}.git`, `https://github.com/${settings.repository}`, `git@github.com:${settings.repository}.git` ].includes(remote)) throw new VerbRefusal('Checkout repository does not match task');
  const worktrees = () => git('-C', common, 'worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean).map(block => {
    const fields = block.split('\0');
    return { path: fields.find(f => f.startsWith('worktree '))!.slice(9), branch: fields.find(f => f.startsWith('branch '))?.slice(7), sha: fields.find(f => f.startsWith('HEAD '))!.slice(5) };
  });
  const list = worktrees();
  const main = list[0].path;
  if (cwd === main) return nothing();
  const target = list.find(w => w.path === cwd);
  if (!target) return nothing();
  if (!target.branch || target.branch === list[0].branch) throw new VerbRefusal('Cleanup requires a linked worktree with its own branch');
  if (git('-C', cwd, 'status', '--porcelain', '--untracked-files=all')) throw new VerbRefusal('Worktree dirty; cleanup refused');
  git('-C', main, 'worktree', 'remove', '--', cwd);
  // The current directory is gone; finish from the surviving checkout.
  const fromMain = (...args: string[]) => git('-C', main, ...args);
  if (worktrees().some(w => w.branch === target.branch)) throw new VerbRefusal('Branch is in use by another worktree');
  const refs = fromMain('for-each-ref', '--format=%(objectname)', target.branch);
  if (refs) {
    if (refs !== target.sha) throw new VerbRefusal('Local branch changed; cleanup refused');
    fromMain('branch', '-D', '--', target.branch.slice(11));
  }
  const removed = [cwd, ...(refs ? [target.branch.slice(11)] : [])];
  return { command: 'task-cleanup', requestId, alias: actor.role, removed, next: `Removed ${removed.join(' and ')}; finish` };
}
