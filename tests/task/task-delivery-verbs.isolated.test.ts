import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { writeFileSync, readFileSync } from 'node:fs';
import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { deliveryCandidate, assign, data, mergeCalls, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as child from 'node:child_process';
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import * as ownerCommandReceipt from '../../src/cli/command-receipt.js';
import * as ownerTaskObservation from '../../src/task/task-observation.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';
import { setConfigSource } from '../../src/config/config-source.js';
import { managementKey, stopManagement } from '../../src/runtime/management-state.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';


const fixtureFile = scopedConfigFile();

beforeEach(() => {
  const role = verbState.f.config.roles.coordinator;
  role.permissions = [...new Set([...role.permissions, 'task.ready' as const, 'delivery.execute' as const])];
});

it('splits direct readiness and delivery authority while preserving dependent promotion in delivery', () => {
  const f = verbState.f;
  f.config.roles.planner = { ...f.config.roles.coordinator, permissions: ['github.update', 'task.ready'] };
  f.config.roles.shipper = { ...f.config.roles.coordinator, permissions: ['github.update', 'delivery.execute'] };
  const planner = { role: 'planner', sessionId: 'planning-session' }, shipper = { role: 'shipper', sessionId: 'delivery-session' };
  f.issues.get(8)!.labels = [{ name: 'waiting' }];
  expect(run('task-ready', {}, planner).command).toBe('task-ready');
  expect(f.issues.get(8)!.labels).toContainEqual({ name: 'ready' });
  expect(() => run('deliver', { pr: 17 }, planner)).toThrow('Forbidden: delivery.execute');
  expect(() => run('task-ready', {}, shipper)).toThrow('Forbidden: task.ready');
  deliveryCandidate();
  f.issues.get(11)!.labels = [{ name: 'waiting' }];
  f.native.issues.get(8)!.blocking.nodes = [f.native.issues.get(11)!];
  f.native.issues.get(11)!.blockedBy.nodes = [f.native.issues.get(8)!];
  expect(run('deliver', { pr: 17 }, shipper)).toMatchObject({ merged: true, closed: true, promoted: [11] });
});

it('checks persisted workflow STOP at the merge boundary of ordinary delivery', async () => {
  deliveryCandidate();
  const { f } = verbState;
  const directory = temporaryDirectory('delivery-workflow-state-');
  try {
    f.config.state = { ...f.config.state, directory: directory.path };
    f.config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture', supervisorWaitMs: 1000, coordinatorWaitMs: 1000 } } };
    const deliver = () => run('deliver', { pr: 17 }, data.actors.coordinator);
    expect(deliver).toThrow('requires a selected installation configuration');
    setConfigSource(f.config, fixtureFile.path);
    await stopManagement(f.config, managementKey(fixtureFile.path));
    expect(deliver).toThrow('STOP is active for this installation');
    expect(mergeCalls()).toHaveLength(0);
  } finally { directory.remove(); }
});

it.each(['task-ready', 'deliver'] as const)('requires transport and operation authority before observing %s', command => {
  const f = verbState.f, permission = command === 'task-ready' ? 'task.ready' : 'delivery.execute';
  const fields = command === 'deliver' ? { pr: 17 } : {};
  const before = f.calls.length;
  f.config.roles.coordinator.permissions = ['github.update'];
  expect(() => run(command, fields, data.actors.coordinator)).toThrow(`Forbidden: ${permission}`);
  f.config.roles.coordinator.permissions = [permission];
  expect(() => run(command, fields, data.actors.coordinator)).toThrow('Forbidden: github.update');
  expect(f.calls).toHaveLength(before);
});


it.each(['task-ready', 'deliver'])('refuses %s while another actor has an unfinished command', command => {
  const state = verbState.f.state();
  state.requests.push(ownerCommandReceipt.commandReceipt(data.actors.implementer, { verb: 'task-impl', issue: 8, pr: 17, head: data.candidateSha, alias: 'implementer-8', recovery: 'Repeat result' }, {}, state.updatedAt));
  verbState.f.setState(state);
  expect(() => run(command, command === 'deliver' ? { pr: 17 } : {}, data.actors.coordinator)).toThrow('wait for implementer-8 task-impl');
  expect(verbState.f.calls.some(c => c.patch)).toBe(false);
});


it('serializes a second writer arriving between canonical preflight and PATCH', () => {
  run('task-impl', { pr: 17, summary: 'Initial result' });
  const initialResult = verbState.f.state().progress;
  assign();
  let interleaved = false;
  let refusal: unknown;
  verbState.f.hook((endpoint, patch) => {
    if (interleaved || !patch || !endpoint.endsWith('/issues/8')) return;
    interleaved = true;
    try { run('task-impl', { pr: 17, summary: 'Concurrent result' }); } catch (error) { refusal = error; }
  });
  review();
  expect(interleaved).toBe(true);
  expect(refusal).toBeInstanceOf(ownerVerbRefusal.VerbRefusal);
  expect(verbState.f.state().progress).toEqual(initialResult);
  expect(verbState.f.state().requests.some(r => r.command?.verb === 'task-impl')).toBe(true);
});


it('records delivery before deferring a pending dependent and recovers on explicit retry', () => {
  verbState.f.native.issues.get(8)!.blocking.nodes = [verbState.f.native.issues.get(11)!];
  verbState.f.native.issues.get(11)!.blockedBy.nodes = [verbState.f.native.issues.get(8)!];
  deliveryCandidate();
  const dependent = data.canonicalState(11);
  dependent.requirements.snapshot = ownerTaskObservation.issueRequirements(data.header('#8'));
  dependent.requirements.hash = createHash('sha256').update(dependent.requirements.snapshot).digest('hex');
  dependent.requests.push({ id: 'pending-decide', digest: 'a'.repeat(64), publication: { pr: 17, sha: data.candidateSha, workCycle: 1, status: 'pending', error: null } });
  verbState.f.setState(dependent, data.header('#8'));
  verbState.f.issues.get(11)!.labels = [{ name: 'waiting' }];
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  dependent.requests[0].publication!.pr = 19;
  verbState.f.setState(dependent, data.header('#8'));
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => String(args?.[1]).endsWith('/pulls/19')
    ? JSON.stringify({ head: { sha: data.candidateSha }, state: 'open', merged: false }) : transport(command, args, options));
  const result = run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(result).toMatchObject({ merged: true, closed: true, promoted: [], deferred: [{ issue: 11, reason: 'pending pending-decide', command: 'i247 task-ready --role coordinator --session director --issue 11' }] });
  expect(result.next).toContain('promotion deferred: #11 (pending pending-decide)');
  expect(verbState.f.state().delivery).toMatchObject({ pr: 17, sha: data.candidateSha });
  const version = verbState.f.state().version;
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ deferred: [{ issue: 11 }] });
  expect(verbState.f.state().version).toBe(version);
  dependent.requests[0].publication!.status = 'published';
  verbState.f.setState(dependent, data.header('#8'));
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ promoted: [11], deferred: [] });
  expect(mergeCalls()).toHaveLength(1);
});


it('recovers missing delivery records after merge and uncertain record writes', () => {
  deliveryCandidate(); verbState.f.pull.merged = true; verbState.f.issues.get(8)!.state = 'closed';
  const status = (): unknown => {
    const output: string[] = [];
    runSynchronousCli(['task-status', '--config', fixtureFile.path, '--issue', '8', '--format', 'json'], value => output.push(value));
    return JSON.parse(output[0]);
  };
  const original = readFileSync(fixtureFile.path, 'utf8');
  writeFileSync(fixtureFile.path, JSON.stringify({ ...loadConfig(fixtureFile.path), workflow: deliveryWorkflowFixture() }));
  try {
    const result = status();
    expect(result).toHaveProperty('phase', 'Delivered (record pending)');
    expect(result).toHaveProperty('next', expect.stringContaining('--issue 8 --pr 17'));
    expect(result).toHaveProperty('next', expect.stringContaining(`i247 deliver --config '${fixtureFile.path}' --role coordinator`));
  } finally {
    writeFileSync(fixtureFile.path, original);
  }
  verbState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/issues/8')) throw new Error('Record outage'); });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Record outage');
  verbState.f.hook();
  run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(status()).toHaveProperty('phase', 'Delivered — merge and closure recorded');
  expect(mergeCalls()).toHaveLength(0);
});


it('refuses conflicting delivery record writes and recovers uncertain readback', () => {
  deliveryCandidate();
  const originalBody = verbState.f.issues.get(8)!.body;
  verbState.f.hook(endpoint => {
    if (endpoint === 'user' && verbState.f.pull.merged) verbState.f.issues.get(8)!.body += '\nConcurrent edit';
  });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Issue changed before delivery record');
  verbState.f.hook();
  verbState.f.issues.get(8)!.body = originalBody;
  verbState.f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) verbState.f.issues.get(8)!.body += '\nReadback changed'; });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Delivery record readback mismatch');
  verbState.f.afterWrite();
  verbState.f.setState(verbState.f.state());
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  const state = verbState.f.state(); state.delivery!.sha = data.previousSha; state.delivery!.futureField = { retained: true }; verbState.f.setState(state);
  run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(verbState.f.state().delivery).toMatchObject({ sha: data.candidateSha, futureField: { retained: true } });
});


it('keeps delivery successful when dependent discovery is unavailable', () => {
  run('task-impl', { pr: 17, summary: 'Discovery outage candidate' });
  verbState.f.pull.draft = false;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.includes('graphql') && verbState.f.issues.get(8)!.state === 'closed') throw new Error('Discovery unavailable');
    return transport(command, args, options);
  });
  const result = run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(verbState.f.state().delivery?.sha).toBe(data.candidateSha);
  expect(result.next).toContain('dependent promotion discovery deferred: Discovery unavailable');
  expect(result.next).toContain('i247 deliver --role coordinator --session director --issue 8 --pr 17');
  vi.mocked(child.execFileSync).mockImplementation(transport);
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ discoveryError: null });
});

it.each(['pr', 'issue'])('observes applied %s writes after a transient 503 before explicit retry', operation => {
  deliveryCandidate();
  failAfterApplied(args => args[0] === operation);
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('retry the same command');
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  expect(mergeCalls()).toHaveLength(1);
  expect(vi.mocked(child.execFileSync).mock.calls.filter(c => c[1]?.[0] === 'issue')).toHaveLength(1);
});

it.each([true, false])('handles post-delivery label failure with transient=%s', transient => {
  deliveryCandidate();
  const settings = verbState.f.config.githubReadiness!;
  settings.stateLabels = loadConfig(new URL('../fixtures/factory.yaml', import.meta.url).pathname).githubReadiness!.stateLabels;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.includes('graphql') && verbState.f.pull.merged) throw Object.assign(new Error('private'), { stderr: transient ? 'HTTP 502' : 'invalid request' });
    return transport(command, args, options);
  });
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  if (!transient) {
    expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('private');
    return;
  }
  const warning = vi.mocked(process.stderr.write);
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  expect(verbState.f.state().delivery?.sha).toBe(data.candidateSha);
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('i247 pr-status-update --role coordinator --session director'));
  expect(warning.mock.calls.filter(call => String(call[0]).startsWith('warning:'))).toHaveLength(1);
});

it('does not duplicate a review comment applied before a transient response', () => {
  run('task-impl', { pr: 17, summary: 'Verified' });
  assign();
  failAfterApplied(args => args.includes('POST') && String(args[1]).includes('/comments'));
  expect(() => review()).toThrow('retry the same command');
  review();
  expect(verbState.comments).toHaveLength(1);
});

function failAfterApplied(matches: (args: readonly string[]) => boolean) {
  const execute = vi.mocked(child.execFileSync);
  const transport = execute.getMockImplementation()!;
  execute.mockImplementation((command, args, options) => {
    const result = transport(command, args, options);
    if (matches(args!)) {
      execute.mockImplementation(transport);
      throw Object.assign(new Error('private'), { stderr: 'HTTP 503' });
    }
    return result;
  });
}

it('repairs a transient closed-issue label failure through the warned deliver command', async () => {
  deliveryCandidate();
  const labels = await import('../../src/pr/pr-state-label.js');
  const { GithubTransient } = await import('../../src/github/github-limit-error.js');
  verbState.f.config.githubReadiness!.issueStateLabels = {
    'in-progress': { name: 'in-progress', color: 'ededed' },
  };
  verbState.f.issues.get(8)!.labels.push({ name: 'in-progress' });
  vi.spyOn(labels, 'syncIssueStateLabel').mockImplementationOnce(() => { throw new GithubTransient('GitHub temporarily unavailable'); });
  const warning = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true, refreshError: { target: 'issue' } });
  expect(verbState.f.state().delivery?.sha).toBe(data.candidateSha);
  expect(verbState.f.issues.get(8)!.labels).toContainEqual({ name: 'in-progress' });
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('i247 deliver --role coordinator --session director --issue 8 --pr 17'));
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ refreshError: null });
  expect(verbState.f.issues.get(8)!.labels).not.toContainEqual({ name: 'in-progress' });
  expect(mergeCalls()).toHaveLength(1);
});

it('warns on a missing base label and still cleans the branch and promotes dependents', async () => {
  deliveryCandidate();
  const graphql = await import('../../src/github/github-graphql.js');
  const branch = await import('../../src/delivery/delivery-branch.js');
  const dependencies = await import('../../src/task/task-dependencies.js');
  const settings = verbState.f.config.githubReadiness!;
  settings.stateLabels = { ...loadConfig('tests/fixtures/factory.yaml').githubReadiness!.stateLabels!, 'needs-update': { name: 'needs-update', color: 'ededed' } };
  const original = graphql.githubGraphqlRequest;
  vi.spyOn(graphql, 'githubGraphqlRequest').mockImplementation((query, variables) => query.includes('label(name:$label)')
    ? { repository: { label: null, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } } }
    : original(query, variables));
  const cleanup = vi.spyOn(branch, 'deleteDeliveredBranch').mockReturnValue('deleted');
  const dependents = vi.spyOn(dependencies, 'readyDependents').mockReturnValue({ promoted: [9], deferred: [], discoveryError: null });
  const warning = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const result = run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(result).toMatchObject({ merged: true, closed: true, branchCleanup: 'deleted', promoted: [9], refreshError: { target: 'prs' } });
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('fix: gh label create "needs-update"'));
  expect(cleanup).toHaveBeenCalled();
  expect(dependents).toHaveBeenCalled();
});
