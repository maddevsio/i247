import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { repositoryAlias, repositoryStorageKey } from '../github/repository-alias.js';
import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import type { BodyState } from '../publication/github-body.js';
import type { Actor } from '../config/authorization.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export const checkoutCommands = ['task-start', 'task-impl', 'review', 'decide', 'task-cleanup'];

const identitySchema = z.strictObject({ repository: z.string(), issue: z.number(), assignmentId: z.string(), role: z.string(), sessionId: z.string() });
type Identity = z.infer<typeof identitySchema>;
const mergedPlan = z.strictObject({ sha: commitShaSchema, head: commitShaSchema, pr: githubNumberSchema, done: z.boolean() });
const noPullPlan = z.strictObject({ kind: z.literal('no-pr'), sha: commitShaSchema, baseRef: z.string().startsWith('refs/heads/'), baseSha: commitShaSchema, done: z.boolean() });
const recordSchema = z.strictObject({ identity: identitySchema, path: z.string(), token: z.string(), branch: z.string().startsWith('refs/heads/').nullable(),
  plan: z.union([mergedPlan, noPullPlan]).nullable() });
type CheckoutRecord = z.infer<typeof recordSchema>;

/** All process paths come from the trusted checkout and Git's own worktree list. */
export function taskCheckout(identity: Identity, checkout = process.cwd()) {
  identity = { ...identity, repository: repositoryStorageKey(identity.repository) };
  const cwd = fs.realpathSync(checkout);
  const invoke = (root: string, args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const common = fs.realpathSync(resolve(cwd, invoke(cwd, ['rev-parse', '--git-common-dir'])));
  const git = (...args: string[]) => invoke(common, args);
  const verifiedOrigin = () => {
    const remote = git('remote', 'get-url', 'origin');
    if (![`https://github.com/${identity.repository}.git`, `https://github.com/${identity.repository}`, `git@github.com:${identity.repository}.git`].map(repositoryAlias).includes(repositoryAlias(remote))) throw new VerbRefusal('Checkout repository does not match task');
    return remote;
  };
  verifiedOrigin();
  const trees = () => git('worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean).map(block => {
    const fields = block.split('\0');
    const field = (prefix: string) => fields.find(value => value.startsWith(prefix))?.slice(prefix.length);
    const path = field('worktree ');
    const sha = field('HEAD ');
    if (path === undefined || sha === undefined) throw new VerbRefusal('Incomplete Git worktree record');
    return { path, branch: field('branch '), sha, locked: fields.some(value => value === 'locked' || value.startsWith('locked ')) };
  });
  const file = join(common, 'factory-checkouts', createHash('sha256').update(JSON.stringify(identity)).digest('hex') + '.json');
  const record = fs.existsSync(file) ? recordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) : null;
  if (record && JSON.stringify(record.identity) !== JSON.stringify(identity)) throw new VerbRefusal('Checkout binding identity mismatch');
  const save = (value: z.infer<typeof recordSchema>) => {
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  };
  const reservations = (checkoutPath: string, branch: string | null) => {
    if (!fs.existsSync(dirname(file))) return [];
    return fs.readdirSync(dirname(file)).filter(name => name.endsWith('.json') && name !== basename(file)).flatMap(name => {
      const stored = join(dirname(file), name);
      const other = recordSchema.parse(JSON.parse(fs.readFileSync(stored, 'utf8')));
      return !other.plan?.done && (other.path === checkoutPath || (branch !== null && other.branch === branch)) ? [{ stored, other }] : [];
    });
  };
  const fingerprint = (checkoutPath: string) => {
    const info = fs.statSync(checkoutPath, { bigint: true });
    return [info.dev, info.ino, info.birthtimeNs].join(':');
  };
  const release = () => fs.rmSync(file);
  return { cwd, common, git, trees, record, save, reservations, fingerprint, release, identity, verifiedOrigin };
}

/** Called only after canonical ownership validation by the owner's own verbs. */
export function bindTaskCheckout(repository: string, issue: number, assignmentId: string, actor: Actor, checkout?: string, decisionHead?: string, predecessors: string[] = []) {
  const identity = { repository, issue, assignmentId, ...actor };
  const context = taskCheckout(identity, checkout);
  const list = context.trees();
  const own = list.find(w => w.path === context.cwd);
  if (!own || own.path === list[0].path || (own.branch ? own.branch === list[0].branch : !decisionHead || own.sha !== decisionHead)) throw new VerbRefusal(`Task binding requires your linked worktree and its own branch; next: ${checkoutHint(issue, decisionHead)} in a linked worker worktree, then retry`);
  requireDetached(own.branch, decisionHead);
  const binding = { identity: context.identity, path: own.path, token: context.fingerprint(own.path), branch: own.branch ?? null, plan: null };
  if (context.record && !sameCheckout(context.record, binding)) throw new VerbRefusal(`Task checkout already bound or cleanup started; next: ${checkoutHint(issue, decisionHead)}; restore the assigned checkout or finish task-cleanup before reassignment`);
  if (context.record && !predecessors.length) return;
  const previous = context.reservations(binding.path, binding.branch);
  if (previous.some(({ other }) => !canTransfer(other, binding, predecessors))) throw new VerbRefusal('Checkout or branch is already bound to another task/session');
  if (!context.record) context.save(binding);
  // Save the successor first so a failed local removal can be retried without losing ownership.
  for (const { stored } of previous) fs.rmSync(stored);
}

function sameCheckout(record: CheckoutRecord, binding: CheckoutRecord) {
  return record.path === binding.path && record.branch === binding.branch && record.token === binding.token && !record.plan;
}

function canTransfer(record: CheckoutRecord, binding: CheckoutRecord, predecessors: string[]) {
  const { assignmentId } = record.identity;
  return predecessors.includes(assignmentId)
    && JSON.stringify(record.identity) === JSON.stringify({ ...binding.identity, assignmentId })
    && sameCheckout(record, binding);
}

function requireDetached(branch: string | undefined, head: string | undefined) {
  if (head && branch) throw new VerbRefusal(`Decision requires the detached exact PR head; next: git switch --detach ${head}; then retry`);
}

function checkoutHint(issue: number, head?: string) {
  return head ? `git switch --detach ${head}` : `git switch -c task/${issue} origin/HEAD`;
}

/** A confirmed successor assignment releases only the issue's recorded predecessors. */
export function releaseTaskCheckouts(repository: string, issue: number, state: BodyState) {
  for (const entry of state.assignmentHistory ?? []) {
    if (!entry.checkoutReleasedAt) continue;
    const { id: assignmentId, role, sessionId } = entry.assignment;
    const context = taskCheckout({ repository, issue, assignmentId, role, sessionId });
    if (context.record) context.release();
  }
}
