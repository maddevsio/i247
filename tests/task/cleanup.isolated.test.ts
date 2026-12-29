import { randomUUID } from 'node:crypto';
import { bind, changeRecord, common, directory, f, file, fixtureFile, gitState, main, own, readCheckout, run, trees } from '../fixtures/task/cleanup.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as checkout from '../../src/task/checkout.js';
import { execFileSync } from 'node:child_process';
import { runTaskVerb } from '../../src/task/verbs.js';
import { runCli } from '../../src/cli/cli.js';

function assignDecision(actor: typeof actors.reviewer, scope = ['SCOPE'], id = 'owned-work', active = true) {
  const state = f.state();
  state.decisionAssignments.push({ ...state.assignment!, ...actor, scope, id, active });  f.setState(state);
}
function enterOther(branch: string) {
  const other = path.join(directory.path, 'other');  fs.mkdirSync(other);
  trees.push({ path: other, branch, sha: candidateSha });
  vi.mocked(process.cwd).mockReturnValue(other);
}
function removedCalls() {  return vi.mocked(execFileSync).mock.calls.filter(c => c[0] === 'git' && (c[1]!.includes('remove') || c[1]!.includes('-D'))); }
it('retains checkout ownership across repository rename and old origin URLs', () => {
  gitState.remote = 'git@github.com:maddevsio/project-24-7.git';
  checkout.bindTaskCheckout('maddevsio/project-24-7', 8, 'owned-work', actors.implementer);
  bind();
  expect(JSON.parse(fs.readFileSync(file(), 'utf8')) as unknown).toHaveProperty(['identity', 'repository'], 'maddevsio/project-24-7');
});
it('binds ownership durably, deletes only delivered work and supports CLI JSON and completed retries', async () => {
  bind();
  const write = vi.fn<(text: string) => void>();
  const args = ['--config', fixtureFile.path, '--role', 'implementer', '--session', 'builder', '--issue', '8', 'task-cleanup'];
  await assertBudget('cleanup delivered checkout', () => runCli([...args, '--format', 'json'], write));
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ removed: [own, 'feature/task'] });
  expect(trees).toHaveLength(1); expect(gitState.refs).toBe('');
  vi.mocked(process.cwd).mockReturnValue(main); await runCli(args, write);
  expect(write.mock.calls[1][0]).toContain('nothing to remove');
});
it('refuses open issues, unmerged PRs, absent publication and foreign canonical ownership', () => {
  f.issues.get(8)!.state = 'open'; expect(() => run()).toThrow('merged PR and closed');
  f.issues.get(8)!.state = 'closed'; f.pull.merged = false; expect(() => run()).toThrow('merged PR and closed'); f.pull.merged = true;
  const state = f.state(); state.requests = []; f.setState(state); expect(() => run()).toThrow('merged PR and closed');
  expect(() => run({ ...actors.implementer, sessionId: 'foreign' })).toThrow('own task');
  expect(() => run(actors.coordinator)).toThrow('Forbidden');
  expect(() => run({ role: 'constructor', sessionId: 'unknown' })).toThrow('Forbidden');
  const released = f.state(); released.assignment = null; f.setState(released); expect(() => run()).toThrow('own task');
  f.clearFacts(); expect(() => run()).toThrow('own task');
  expect(() => runTaskVerb(f.config, actors.implementer, { command: 'task-cleanup', projectId: 'missing', issue: 8 })).toThrow('readiness contract');
  delete f.config.githubReadiness; expect(() => run()).toThrow('readiness contract');
  expect(removedCalls()).toHaveLength(0);
});
it('rejects a response for another issue or pull request before removing work', () => {
  const issue = f.issues.get(8)!;
  issue.number = 9;
  expect(() => run()).toThrow('GitHub response identity mismatch: issue number');
  issue.number = 8;
  f.pull.number = 18;
  expect(() => run()).toThrow('GitHub response identity mismatch: pull request number');
  expect(removedCalls()).toHaveLength(0);
});

it.each(['reviewer', 'acceptor'])('cleans only the separately bound %s checkout', role => {
  const actor = { role, sessionId: role };
  assignDecision(actor, ['SCOPE'], 'released-without-binding', false); assignDecision(actor);
  expect(() => run(actor)).toThrow('No owned checkout binding');
  expect(() => bind(actor)).toThrow('another task/session'); fs.rmSync(file());
  bind(actor); expect(run(actor)).toMatchObject({ removed: [own, 'feature/task'] });
});
it('refuses unique local commits and unknown ancestry before any destructive operation or plan', () => {
  gitState.unique = '1'; expect(() => run()).toThrow('not proven preserved');
  expect(readCheckout()).toHaveProperty('plan', null);
  gitState.unique = '0'; gitState.failure = 'ancestry'; expect(() => run()).toThrow('not proven preserved');
  expect(removedCalls()).toHaveLength(0); expect(trees).toHaveLength(2); expect(gitState.refs).toBe(candidateSha);
});
it('refuses another task or agent checkout even with valid issue ownership', () => {
  enterOther('refs/heads/other-task');
  expect(() => run()).toThrow('does not match'); expect(() => bind()).toThrow('already bound');
  vi.mocked(process.cwd).mockReturnValue(main); expect(() => run()).toThrow('does not match');
  vi.mocked(process.cwd).mockReturnValue(own);
  fs.rmSync(file()); bind(actors.implementer, 99);
  expect(() => run()).toThrow('No owned checkout binding');
  expect(removedCalls()).toHaveLength(0);
});
it('protects main, detached, unlisted, dirty, changed, reused and externally checked-out branches', () => {
  changeRecord({ path: main }); expect(() => run()).toThrow('main checkout'); changeRecord({ path: own, branch: 'refs/heads/main' }); expect(() => run()).toThrow('main checkout');
  changeRecord({ branch: 'refs/heads/feature/task' });
  gitState.dirty = '?? file'; expect(() => run()).toThrow('dirty'); gitState.dirty = '';
  trees[1].branch = 'refs/heads/other'; expect(() => run()).toThrow('changed'); trees[1].branch = 'refs/heads/feature/task';
  gitState.refs = 'b'.repeat(40); expect(() => run()).toThrow('changed'); gitState.refs = candidateSha;
  trees.push({ path: '/another/checkout', branch: 'refs/heads/feature/task', sha: candidateSha }); expect(() => run()).toThrow('in use'); trees.pop();
  trees.pop(); expect(() => run()).toThrow('missing without');
  expect(removedCalls()).toHaveLength(0);
});
it('rejects invalid binding identities, repositories and rebinding after a plan is persisted', () => {
  gitState.remote = 'git@github.com:foreign/repo.git'; expect(() => run()).toThrow('repository'); gitState.remote = 'git@github.com:maddevsio/i247.git';
  changeRecord({ identity: { ...readCheckout().identity, sessionId: 'foreign' } }); expect(() => run()).toThrow('identity mismatch');
  fs.rmSync(file());
  vi.mocked(process.cwd).mockReturnValue(main); expect(() => bind()).toThrow('linked worktree');
  vi.mocked(process.cwd).mockReturnValue(directory.path); expect(() => bind()).toThrow('linked worktree');
  vi.mocked(process.cwd).mockReturnValue(own); delete trees[1].branch; expect(() => bind()).toThrow('linked worktree');
  trees[1].branch = 'refs/heads/main'; expect(() => bind()).toThrow('linked worktree');
  trees[1].branch = 'refs/heads/feature/task'; bind();
  trees[1].branch = 'refs/heads/reused'; expect(() => bind()).toThrow('already bound'); trees[1].branch = 'refs/heads/feature/task';
  gitState.failure = 'remove'; expect(() => run()).toThrow('uncertain'); expect(() => bind()).toThrow('cleanup started');
});
it.each(['remove', 'after-remove', 'branch', 'after-branch', 'branch-readback', 'remove-readback'])('recovers %s failure after restart from main using only the bound plan', failurePoint => {
  gitState.failure = failurePoint; expect(() => run()).toThrow(/uncertain|readback/);
  vi.mocked(process.cwd).mockReturnValue(main); gitState.failure = '';
  const result = run();
  expect(result.command).toBe('task-cleanup');
  expect(result.removed).toBeInstanceOf(Array);
  expect(gitState.refs).toBe(''); expect(trees).toHaveLength(1);
  expect(run()).toMatchObject({ removed: [] });
});
it('preserves safety on retries when the delivered head, path or branch was reused', () => {
  gitState.failure = 'branch'; expect(() => run()).toThrow('uncertain'); gitState.failure = '';
  vi.mocked(process.cwd).mockReturnValue(main);
  f.pull.head.sha = 'b'.repeat(40); expect(() => run()).toThrow('differs from cleanup plan'); f.pull.head.sha = candidateSha;
  fs.mkdirSync(own); expect(() => run()).toThrow('directory was replaced'); fs.rmSync(own, { recursive: true });
  gitState.refs = 'b'.repeat(40); expect(() => run()).toThrow('changed'); gitState.refs = candidateSha;
  gitState.unique = '1'; expect(() => run()).toThrow('not proven preserved'); gitState.unique = '0';
  expect(run()).toMatchObject({ removed: ['feature/task'] });
});

it('checks post-removal changes and refuses before side effects if plan persistence fails', () => {
  const save = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk unavailable'); });
  expect(() => run()).toThrow('disk unavailable'); expect(removedCalls()).toHaveLength(0); save.mockRestore();
  gitState.failure = 'changed-after-remove'; expect(() => run()).toThrow('changed after removal');
});

it('releases a completed reservation without letting an old cleanup remove a new checkout', () => {
  run();
  fs.mkdirSync(own); trees.push({ path: own, branch: 'refs/heads/feature/task', sha: candidateSha }); gitState.refs = candidateSha;
  bind({ role: 'reviewer', sessionId: 'new-worker' });
  vi.mocked(process.cwd).mockReturnValue(main); expect(run()).toMatchObject({ removed: [] });
  expect(trees).toHaveLength(2); expect(gitState.refs).toBe(candidateSha);
});
it('reserves a branch across paths while allowing unrelated owned checkouts', () => {
  enterOther('refs/heads/feature/task');
  const actor = { role: 'reviewer', sessionId: 'another-owner' };
  expect(() => bind(actor)).toThrow('another task/session');
  trees[2].branch = 'refs/heads/unrelated'; bind(actor);
  expect(fs.readdirSync(path.join(common, 'factory-checkouts'))).toHaveLength(2);
});
it('reports the remaining branch deletion as JSON after a restarted partial cleanup', async () => {
  gitState.failure = 'branch'; expect(() => run()).toThrow('uncertain'); gitState.failure = '';
  vi.mocked(process.cwd).mockReturnValue(main);
  const output = vi.fn<(text: string) => void>();
  await runCli(['--config', fixtureFile.path, '--role', 'implementer', '--session', 'builder', '--issue', '8', '--format', 'json', 'task-cleanup'], output);
  expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ command: 'task-cleanup', removed: ['feature/task'] });
});

it('refuses a recreated path even with the same branch and SHA, and missing worktree directories', () => {
  const token = readCheckout().token;
  changeRecord({ token: randomUUID() });
  expect(() => run()).toThrow('directory was replaced'); expect(() => bind()).toThrow('already bound');
  expect(removedCalls()).toHaveLength(0);
  changeRecord({ token }); gitState.failure = 'remove'; expect(() => run()).toThrow('uncertain');
  fs.rmSync(own, { recursive: true }); vi.mocked(process.cwd).mockReturnValue(main);
  expect(() => run()).toThrow('directory was replaced');
});

it('binds an explicit linked checkout from main and preserves binding refusals', async () => {
  fs.rmSync(file());
  vi.mocked(process.cwd).mockReturnValue(main);
  const explicit = (selected: string, issue = 8) => checkout.bindTaskCheckout('maddevsio/i247', issue, 'owned-work', actors.implementer, selected);
  expect(() => explicit(main)).toThrow('git switch -c task/8 origin/HEAD');
  expect(() => explicit(directory.path)).toThrow('linked worktree');
  f.issues.get(8)!.state = 'open';
  const start = ['--config', fixtureFile.path, '--role', 'implementer', '--session', 'builder', '--issue', '8', '--checkout', own, 'task-start'];
  await runCli(start, () => {});
  f.issues.get(8)!.state = 'closed';
  expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toMatchObject({ path: own, branch: 'refs/heads/feature/task', plan: null });
  explicit(own);
  expect(() => explicit(own, 99)).toThrow('another task/session');
  expect(() => run()).toThrow('does not match');
  const output = vi.fn<(text: string) => void>();
  await runCli(['--config', fixtureFile.path, '--role', 'implementer', '--session', 'builder', '--issue', '8', '--checkout', own, '--format', 'json', 'task-cleanup'], output);
  expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ removed: [own, 'feature/task'] });
});


it.each(['reviewer', 'acceptor'])('binds detached %s checkouts only at the decision head and removes no branch', role => {
  const actor = { role, sessionId: role };
  assignDecision(actor);
  fs.rmSync(file());
  expect(() => checkout.bindTaskCheckout('maddevsio/i247', 8, 'owned-work', actor, own, candidateSha)).toThrow(`git switch --detach ${candidateSha}`);
  delete trees[1].branch;
  const decideBind = (selected = own, issue = 8) => checkout.bindTaskCheckout('maddevsio/i247', issue, 'owned-work', actor, selected, candidateSha);
  expect(() => decideBind(main)).toThrow(`git switch --detach ${candidateSha}`);
  trees[1].sha = 'b'.repeat(40); expect(() => decideBind()).toThrow('linked worktree'); trees[1].sha = candidateSha;
  decideBind(); decideBind();
  expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toMatchObject({ branch: null, plan: null });
  expect(() => decideBind(own, 99)).toThrow('another task/session');
  // Separate detached paths at the same SHA do not reserve a shared branch.
  const ownedFile = file();
  enterOther('refs/heads/other'); delete trees[2].branch;
  checkout.bindTaskCheckout('maddevsio/i247', 99, 'other-work', actor, undefined, candidateSha);
  const otherFile = fs.readdirSync(path.dirname(ownedFile)).map(name => path.join(path.dirname(ownedFile), name)).find(name => name !== ownedFile)!;
  fs.rmSync(otherFile);
  vi.mocked(process.cwd).mockReturnValue(own);
  gitState.dirty = '?? untracked'; expect(() => run(actor)).toThrow('dirty'); gitState.dirty = '';
  trees[1].branch = 'refs/heads/new'; expect(() => run(actor)).toThrow('changed'); delete trees[1].branch;
  gitState.failure = 'after-remove'; expect(() => run(actor)).toThrow('uncertain'); gitState.failure = '';
  vi.mocked(process.cwd).mockReturnValue(main);
  expect(run(actor)).toMatchObject({ removed: [] });
  expect(run(actor)).toMatchObject({ removed: [] });
  expect(gitState.refs).toBe(candidateSha);
  expect(run(actor).next).toContain("original reviewer branch ownership is unverified");
  expect(removedCalls().some(c => c[1]!.includes('-D'))).toBe(false);
});

it.each(['task-start', 'task-impl'])('keeps detached checkouts forbidden for %s', command => {
  fs.rmSync(file()); delete trees[1].branch; f.issues.get(8)!.state = 'open';
  expect(() => runTaskVerb(f.config, actors.implementer, { command, projectId: 'example', issue: 8, ...(command === 'task-impl' ? { pr: 17, summary: 'Done' } : {}) })).toThrow('linked worktree');
  expect(fs.readdirSync(path.join(common, 'factory-checkouts'))).toEqual([]);
});

it.each(['review', 'decide'])('publishes %s from a detached linked checkout at the observed PR head', command => {
  const actor = command === 'review' ? actors.reviewer : actors.acceptor;
  f.issues.get(8)!.state = 'open'; f.pull.merged = false;
  runTaskVerb(f.config, actors.implementer, { command: 'task-impl', projectId: 'example', issue: 8, pr: 17, summary: 'Candidate ready' });
  fs.rmSync(file()); delete trees[1].branch;
  f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'DECISION', meaning: 'Independent decision', source: command === 'review' ? 'review' : 'decision', next: 'Decide', requiredForDelivery: false });
  assignDecision(actor, ['DECISION'], 'decision-work');
  const publish = () => runTaskVerb(f.config, actor, { command, projectId: 'example', issue: 8, pr: 17, verdict: command === 'review' ? 'approve' : 'accept', notes: '## Checked\nExact candidate inspected' });
  trees[1].sha = 'b'.repeat(40); expect(publish).toThrow('linked worktree'); trees[1].sha = candidateSha;
  publish();
  expect(f.state().decisions).toEqual(expect.arrayContaining([expect.objectContaining({ sha: candidateSha })]));
  expect(f.state().requests.some(r => r.publication?.status === 'published')).toBe(true);
  expect(f.comments.get(17)?.some(comment => typeof comment === 'object' && comment !== null && 'body' in comment
    && typeof comment.body === 'string' && comment.body.includes('@ ' + candidateSha))).toBe(true);
  expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toMatchObject({ branch: null, path: own });
});

it('selects submission authority by capability for a renamed worker', () => {
  f.config.roles.builder = f.config.roles.implementer;
  delete f.config.roles.implementer;
  const actor = { role: 'builder', sessionId: 'builder' };
  const state = f.state(); state.assignment!.role = actor.role; f.setState(state);
  fs.rmSync(file()); bind(actor);
  expect(run(actor)).toMatchObject({ removed: [own, 'feature/task'] });
});

it('reports missing original-branch evidence after cleaning a detached squash-delivered checkout', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  const git = (...args: string[]) => actual.execFileSync('git', ['-C', main, ...args], { encoding: 'utf8' }).trim();
  fs.rmSync(file());
  fs.rmdirSync(own);
  git('init', '-b', 'main');
  git('config', 'user.name', 'Cleanup Test');
  git('config', 'user.email', 'cleanup@example.invalid');
  git('remote', 'add', 'origin', gitState.remote);
  git('commit', '--allow-empty', '-m', 'Base');
  git('worktree', 'add', '-b', 'rev-unattributed', own);
  fs.writeFileSync(path.join(own, 'change'), 'candidate');
  git('-C', own, 'add', 'change');
  git('-C', own, 'commit', '-m', 'Candidate');
  const head = git('-C', own, 'rev-parse', 'HEAD');
  git('-C', own, 'switch', '--detach', head);
  git('merge', '--squash', 'rev-unattributed');
  git('commit', '-m', 'Squash delivery');
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) =>
    command === 'git' ? actual.execFileSync(command, args!, options) : transport(command, args, options));
  assignDecision(actors.reviewer);
  f.pull.head.sha = head;
  checkout.bindTaskCheckout('maddevsio/i247', 8, 'owned-work', actors.reviewer, own, head);
  const result = run(actors.reviewer);
  expect(result.removed).toEqual([own]);
  expect(result.next).toContain('original reviewer branch ownership is unverified');
  expect(fs.existsSync(own)).toBe(false);
  expect(git('rev-parse', 'refs/heads/rev-unattributed')).toBe(head);
});
