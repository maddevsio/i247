import * as artifacts from '../../src/publication/github-merge-result.js';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import * as target from '../../src/ci/ci-merge-result.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { attemptAcceptedWorkflowDelivery, deliverAssignedWorkflowTask } from '../../src/delivery/workflow-delivery.js';
import { mergeResultRef } from '../../src/delivery/merge-result.js';
import * as githubProcess from '../../src/github/github-process.js';
import * as github from '../../src/pr/pr-observation.js';
import * as decisions from '../../src/publication/workflow-decisions.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate } from '../../src/runtime/management-state.js';
import * as taskFields from '../../src/task/task-delivery-verbs.js';
import * as throttle from '../../src/throttle/throttle-runtime.js';
import { selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('../../src/github/github-process.js', async original => ({
  ...await original<typeof import('../../src/github/github-process.js')>(), githubExec: vi.fn(),
}));

const [tested, mergedCommit, tree] = ['c', 'd', 'e'].map(letter => letter.repeat(40));
const environment = 'fixture';

type Startup = Parameters<Parameters<typeof withStartupFixture>[0]>[0];
async function prepare({ config, path }: Startup) {
  const contract = selectFixtureDecisionRoles(config, { issue: 878, environment, project: 'fixture', scopeLabel: 'approved' });
  config.delivery.freshness = 'merge-result';
  config.roles.dispatcher.permissions.push('delivery.execute');
  config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
  config.topology.actors = { ...config.topology.actors, implementer: { placement: 'standalone' } };
  writeFileSync(path, stringify(config));
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: 'management', workflow: 'i247-management', status: 'running' }));
  const assignment = await recordWorkflowAssignment(config, key, 878, () => 'approved scope');
  const worker = { threadId: 'worker', environment };
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { pr: 17, head, repository: contract.repository });
  const verified = vi.spyOn(decisions, 'checkWorkflowDeliveryAdmission').mockResolvedValue({
    review: 'review', acceptance: 'acceptance', ci: { status: 'success', base, tested, reason: 'required checks passed', run: 'ci', wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 },
  });
  vi.spyOn(taskFields, 'requireDeliveryTaskFields').mockImplementation(() => {});
  vi.spyOn(throttle, 'requireThrottle').mockImplementation(() => {});
  vi.spyOn(github, 'githubPages').mockReturnValue([]);
  const native = nativeDelivery(candidate.repository, config.githubReadiness!.bodyWriter);
  const observeTuple = vi.spyOn(target, 'observeMergeResult').mockReturnValue({ head, base, merge: tested, ref: 'main', pr: 17 });
  const output = vi.fn<(value: string) => void>();
  const invoke = (issue = '878', pr = '17', role = 'dispatcher', format = 'json') => runCli(['deliver', '--config', path, '--issue', issue, '--pr', pr,
    '--role', role, '--session', 'coordinator', '--format', format], output);
  return { native, verified, observeTuple, invoke, output, path, assignment, candidate };
}

function nativeDelivery(repository: string, login: string) {
  const state = { merged: false, closed: false, draft: false, pullClosed: false, laggingPullState: false, closeUnavailable: false, loseReply: false, actualTree: tree, viewer: login };
  const read = vi.spyOn(github, 'github').mockImplementation(endpoint => {
    if (endpoint === 'user') return { login: state.viewer };
    if (endpoint.endsWith('/pulls/17')) return {
      number: 17, draft: state.draft, state: state.merged && !state.laggingPullState || state.pullClosed ? 'closed' : 'open', merged: state.merged,
      merge_commit_sha: state.merged ? mergedCommit : tested, body: 'Closes #878',
      base: { ref: 'main', repo: { full_name: repository } },
      head: { ref: 'i247/issue-878', sha: head, repo: { full_name: repository } },
    };
    if (endpoint.endsWith('/issues/878')) return { state: state.closed ? 'closed' : 'open', body: 'Approved work' };
    if (endpoint.includes('/git/matching-refs/')) return [];
    if (endpoint.includes('/branches/')) return { protected: true, commit: { sha: head } };
    if (endpoint.endsWith(`/commits/${tested}`)) return { sha: tested, parents: [{ sha: base }], commit: { tree: { sha: tree } } };
    if (endpoint.endsWith(`/commits/${mergedCommit}`)) return { sha: mergedCommit, parents: [{ sha: base }], commit: { tree: { sha: state.actualTree } } };
    throw new Error(`Unexpected GitHub observation ${endpoint}`);
  });
  const write = vi.mocked(githubProcess.githubExec).mockImplementation((_exe, args) => {
    if (args[0] === 'pr' && args[1] === 'merge') {
      expect(args).toContain('--match-head-commit');
      expect(args).toContain(head);
      state.merged = true;
      if (state.loseReply) throw new Error('response lost after GitHub merged');
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'close') {
      if (state.closeUnavailable) throw new Error('issue closure unavailable');
      state.closed = true;
      return '';
    }
    throw new Error(`Unexpected GitHub mutation ${args.join(' ')}`);
  });
  return { state, read, write };
}

function mutations(native: ReturnType<typeof nativeDelivery>) {
  return native.write.mock.calls.map(([, args]) => args.slice(0, 2));
}

async function withDeliveryFixture(action: (fixture: Awaited<ReturnType<typeof prepare>>) => Promise<void>) {
  await withStartupFixture(async config => action(await prepare(config)));
}

it('requires the assigned T3 candidate and reuses the verified merge and close transport', async () => {
  await withDeliveryFixture(async ({ native, invoke, output }) => {
    await expect(invoke('879')).rejects.toThrow('selected T3 installation');
    await expect(invoke('878', '18')).rejects.toThrow('recorded T3 candidate');
    await expect(invoke('878', '17', 'implementer')).rejects.toThrow('Forbidden: github.update');
    native.state.draft = true;
    await expect(invoke()).rejects.toThrow('open, ready PR');
    native.state.draft = false;
    native.state.pullClosed = true;
    await expect(invoke()).rejects.toThrow('open, ready PR');
    native.state.pullClosed = false;
    expect(native.write).not.toHaveBeenCalled();
    await invoke();
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ merged: true, closed: true, verification: { status: 'matched', expectedBase: base, testedMerge: tested } });
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
    await invoke('878', '17', 'dispatcher', 'text');
    expect(output.mock.lastCall![0]).toContain('Report the verified merge and issue closure');
    native.state.merged = false;
    await expect(invoke()).rejects.toThrow('completed receipt');
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
  });
});

it.each([
  ['base movement', 'SELECT 1', tree, 'exact GitHub delivery tuple changed'],
  ['STOP', 'INSERT INTO management_stop (id, stopped) VALUES (1, 1)', base, 'STOP is active'],
  ['candidate movement', `UPDATE workflow_candidate SET head = '${mergedCommit}'`, base, 'assignment or candidate changed'],
])('blocks after planning when the final observation sees %s', async (_reason, sql, observedBase, error) => {
  await withDeliveryDatabase(async ({ native, invoke, observeTuple }, database) => {
    observeTuple.mockImplementationOnce(() => {
      database.exec(sql);
      return { pr: 17, head, ref: 'main', base: observedBase, merge: tested };
    });
    await expect(invoke()).rejects.toThrow(error);
    expect(native.write).not.toHaveBeenCalled();
  });
});

it('observes a lost merge response before retrying and closes the issue once', async () => {
  await withDeliveryDatabase(async ({ native, invoke, output, verified, path, assignment, candidate }, database) => {
    native.state.loseReply = true;
    await expect(invoke()).rejects.toThrow('inspect task-status and PR merge state');
    expect(native.state.merged).toBe(true);
    expect(native.state.closed).toBe(false);
    database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    await expect(deliverAssignedWorkflowTask(path, actor, assignment, candidate)).rejects.toThrow('STOP is active');
    expect(mutations(native)).toEqual([['pr', 'merge']]);
    expect(native.state.closed).toBe(false);
    database.exec('DELETE FROM management_stop');
    await invoke();
    await invoke();
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ merged: true, closed: true, verification: { status: 'matched' } });
    expect(verified).toHaveBeenCalledOnce();
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
  });
});

it('refuses to complete delivery when the GitHub readback does not match the tested tree', async () => {
  await withDeliveryFixture(async ({ native, invoke }) => {
    native.state.actualTree = mergedCommit;
    await expect(invoke()).rejects.toThrow('merge-parent verification mismatch');
    expect(native.state.closed).toBe(false);
    await expect(invoke()).rejects.toThrow('merge-parent verification mismatch');
    expect(mutations(native)).toEqual([['pr', 'merge']]);
  });
});

it('refuses a merge without an intent, a changed PR and an unpinned CI revision', async () => {
  await withDeliveryFixture(async ({ native, invoke, verified, path, assignment, candidate }) => {
    native.state.merged = true;
    await expect(invoke()).rejects.toThrow('without a retained T3 delivery receipt');
    native.state.merged = false;
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      const observed = read(endpoint);
      if (!endpoint.endsWith('/pulls/17')) return observed;
      const pull = observed as { head: { sha: string } };
      return { ...pull, head: { ...pull.head, sha: mergedCommit } };
    });
    await expect(invoke()).rejects.toThrow('differs from the recorded T3 delivery candidate');
    native.read.mockImplementation(read);
    const evidence = await verified.getMockImplementation()!(path, assignment, candidate);
    verified.mockResolvedValueOnce({ ...evidence, ci: { ...evidence.ci, base: null } });
    await expect(invoke()).rejects.toThrow('requires the exact base and tested commit');
    expect(native.write).not.toHaveBeenCalled();
  });
});

it('requires merge-result freshness for an explicit T3 delivery', async () => {
  await withStartupFixture(async fixture => {
    const { invoke, native } = await prepare(fixture);
    fixture.config.delivery.freshness = 'head-contains-base';
    writeFileSync(fixture.path, stringify(fixture.config));
    await expect(invoke()).rejects.toThrow('merge-result');
    expect(native.write).not.toHaveBeenCalled();
  });
});

type DeliveryDatabase = import('node:sqlite').DatabaseSync;
async function withDeliveryDatabase(action: (fixture: Awaited<ReturnType<typeof prepare>>, db: DeliveryDatabase) => Promise<void>) {
  await withStartupFixture(async fixture => {
    const delivery = await prepare(fixture);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(fixture.config));
    try { await action(delivery, database); } finally { database.close(); }
  });
}

it('refuses to mark delivery complete if the retained intent disappears during readback', async () => {
  await withDeliveryDatabase(async ({ invoke, native }, database) => {
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (endpoint.endsWith(`/commits/${mergedCommit}`)) database.exec('DELETE FROM workflow_delivery');
      return read(endpoint);
    });
    await expect(invoke()).rejects.toThrow('no matching retained SQLite receipt');
    await expect(invoke()).rejects.toThrow('without a retained T3 delivery receipt');
    expect(mutations(native).filter(([verb]) => verb === 'pr')).toEqual([['pr', 'merge']]);
  });
});

it.each([false, true])('checks the account before merge or recovery writes (merged: %s)', async merged => {
  await withDeliveryFixture(async ({ native, invoke }) => {
    if (merged) {
      native.state.loseReply = true;
      await expect(invoke()).rejects.toThrow('inspect task-status and PR merge state');
    }
    native.state.viewer = 'different-account';
    await expect(invoke()).rejects.toThrow('Authenticated account is not the configured sole body writer');
    expect(mutations(native)).toEqual(merged ? [['pr', 'merge']] : []);
  });
});

it('delivers only the admitted T3 result and reconciles a replay without duplicate mutations', async () => {
  await withDeliveryFixture(async ({ native, path, assignment, candidate }) => {
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    const deliver = (scope = assignment, revision = candidate) => deliverAssignedWorkflowTask(path, actor, scope, revision);
    await expect(deliver({ ...assignment, run: 'another-run' })).rejects.toThrow('changed before delivery');
    await expect(deliver({ ...assignment, requirements: 'superseded scope' })).rejects.toThrow('changed before delivery');
    await expect(deliver(assignment, { ...candidate, head: mergedCommit })).rejects.toThrow('changed before delivery');
    await expect(deliver(assignment, { ...candidate, repository: 'other/repo' })).rejects.toThrow('changed before delivery');
    expect(mutations(native)).toEqual([]);
    const historicalRef = mergeResultRef({ pr: 908, head, base });
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (endpoint.includes('/git/matching-refs/')) return [{ ref: historicalRef, object: { sha: tested } }];
      if (endpoint.endsWith('/pulls/908')) return { state: 'closed', head: { sha: head }, base: { ref: 'retired' } };
      if (endpoint.endsWith('/branches/retired')) throw new Error('HTTP 404');
      return read(endpoint);
    });
    const delivered = { head, merged: true, closed: true };
    await expect(deliver()).resolves.toMatchObject(delivered);
    await expect(deliver()).resolves.toMatchObject(delivered);
    expect(native.write).toHaveBeenCalledTimes(2);
    expect(native.read).not.toHaveBeenCalledWith(`repos/${candidate.repository}/pulls/908`);
  });
});

it('distinguishes changed exact evidence from transport failures and recovers the same accepted head', async () => {
  await withDeliveryFixture(async ({ native, path, assignment, candidate, observeTuple, verified }) => {
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    const latestBase = vi.spyOn(target, 'observeBaseBranch').mockReturnValue(base);
    const attempt = () => attemptAcceptedWorkflowDelivery(path, actor, { assignment, candidate }, { base, tested });
    observeTuple.mockImplementationOnce(() => { throw new Error('temporary GitHub outage'); });
    await expect(attempt()).resolves.toMatchObject({ status: 'blocked' });
    verified.mockRejectedValueOnce('transport unavailable');
    latestBase.mockImplementationOnce(() => { throw new Error('base lookup unavailable'); });
    await expect(attempt()).resolves.toEqual({ status: 'blocked', reason: 'transport unavailable' });
    latestBase.mockReturnValueOnce(tree);
    verified.mockRejectedValueOnce(new Error('exact CI is stale'));
    await expect(attempt()).resolves.toMatchObject({ status: 'stale' });
    verified.mockRejectedValueOnce(new Error('GitHub regenerated the merge commit'));
    observeTuple.mockReturnValueOnce({ head, base, merge: tree, ref: 'main', pr: 17 });
    await expect(attempt()).resolves.toMatchObject({ status: 'stale' });
    expect(native.write).not.toHaveBeenCalled();
    await expect(attempt()).resolves.toEqual({ status: 'delivered', reason: null });
    expect(native.write).toHaveBeenCalledTimes(2);
    expect(native.state).toMatchObject({ merged: true, closed: true });
  });
});

it('recovers a retained merge through closure and cleanup failures even after main advances', async () => {
  await withDeliveryDatabase(async ({ native, path, assignment, candidate, verified }, database) => {
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    const attempt = () => attemptAcceptedWorkflowDelivery(path, actor, { assignment, candidate }, { base, tested });
    native.state.laggingPullState = true;
    native.state.closeUnavailable = true;
    const newerBase = vi.spyOn(target, 'observeBaseBranch').mockReturnValue(mergedCommit);
    await expect(attempt()).resolves.toEqual({ status: 'blocked', reason: 'issue closure unavailable' });
    expect(native.state).toMatchObject({ merged: true, closed: false });
    expect(database.prepare('SELECT base, tested, completed FROM workflow_delivery').get()).toEqual({ base, tested, completed: 0 });
    database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
    await expect(attempt()).rejects.toThrow('STOP is active');
    expect(native.write).toHaveBeenCalledTimes(2);
    database.exec('DELETE FROM management_stop');

    native.state.closeUnavailable = false;
    const cleanup = vi.spyOn(artifacts, 'cleanupGithubMerges').mockImplementationOnce(() => { throw new Error('cleanup unavailable'); });
    await expect(attempt()).resolves.toEqual({ status: 'blocked', reason: 'cleanup unavailable' });
    expect(native.state.closed).toBe(true);
    expect(database.prepare('SELECT completed FROM workflow_delivery').get()).toEqual({ completed: 1 });
    await expect(attempt()).resolves.toEqual({ status: 'delivered', reason: null });
    expect(newerBase).not.toHaveBeenCalled();
    expect(verified).toHaveBeenCalledOnce();
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(mutations(native).filter(([command]) => command === 'pr')).toEqual([['pr', 'merge']]);
    expect(native.write).toHaveBeenCalledTimes(3);
  });
});
