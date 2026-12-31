import { fixtureFile, expectCoordinatorDelivery, assign, data, decide, mergeCalls, review, run, useDocumentedConfig, verbState } from '../fixtures/task-verb-fixture.js';
import { completePeerDelivery, scopeDeliveryFixture, verifyReplayRefusals } from '../fixtures/delivery/scoped-merge.js';
import { restoreLogicalLabels } from '../../src/config/cooperative-labels.js';
import { githubRequest } from '../../src/github/request.js';
import { runTaskVerb } from '../../src/task/verbs.js';
import { mergeResultCandidate, wireMergeCandidate } from '../fixtures/delivery/merge-result.js';
import * as issueState from '../../src/publication/installation-issue-state.js';
import { localDeliveries } from '../../src/delivery/marker.js';
import { deliverySteps } from '../../src/delivery/step-log.js';
import * as ci from '../../src/ci/queue-ci.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import { deliverWithCi } from '../../src/task/delivery-ci.js';
import * as commits from '../fixtures/github-commit-response.js';
import * as child from 'node:child_process';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import * as api from '../../src/ci/api.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';

beforeEach(() => {
  const role = verbState.f.config.roles.coordinator;
  role.permissions = [...new Set([...role.permissions, 'delivery.execute' as const])];
});

const candidate = (short = false) => mergeResultCandidate(vi.mocked(child.execFileSync), short);

it('delivers a behind clean PR with short-title CI without commits or repeated decisions', () => {
  const c = candidate(true);
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true, head: c.head });
  const after = c.f.state();
  expect(after.progress).toEqual(c.before.progress);
  expect(after.decisions).toEqual(c.before.decisions);
  expect(c.f.pull.head.sha).toBe(c.head);
  expect(c.f.pull.body).toContain('- [x] Full CI green on exact head');
  expect(mergeCalls()).toHaveLength(1);
  expect(vi.mocked(child.execFileSync).mock.calls.some(call => call[0] === 'git' && call[1]?.[0] === 'push')).toBe(false);
  expectCoordinatorDelivery();
  expect(mergeCalls()).toHaveLength(1);
});

it.each(['missing', 'moved'])('completes delivery with a notice when leased cleanup finds a %s ref', async mode => {
  const c = candidate();
  const ref = `refs/i247/merge-result/pr-17/${c.f.pull.base.sha.slice(0, 12)}/${c.head.slice(0, 12)}`;
  let artifacts = [{ ref, object: { sha: c.merge } }];
  const notice = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (String(args?.[1]).includes('/matching-refs/')) return JSON.stringify(artifacts);
    if (command === 'git' && args?.[0] === 'push') {
      expect(args).toContain(`--force-with-lease=${ref}:${c.merge}`);
      expect(c.f.state().delivery).toMatchObject({ pr: 17, sha: c.head });
      expect(c.f.issues.get(8)!.state).toBe('closed');
      artifacts = mode === 'missing' ? [] : [{ ref, object: { sha: c.actual } }];
      throw Object.assign(new Error('git push rejected'), { status: 1, stderr: '! [rejected] (delete) (stale info)' });
    }
    const result = transport(command, args, options);
    if (args?.[0] === 'pr') c.f.pull.state = 'closed';
    return result;
  });
  expect(await cliJson(c, 'deliver', ['--role', 'coordinator', '--session', 'director', '--pr', '17']))
    .toMatchObject({ merged: true, closed: true, head: c.head });
  expect(c.f.state().delivery).toMatchObject({ pr: 17, sha: c.head });
  expect(verbState.branchExists).toBe(false);
  expect(notice).toHaveBeenCalledWith(expect.stringContaining(`NOTICE: merge-result cleanup skipped ${ref}`));
  expect(artifacts).toEqual(mode === 'missing' ? [] : [{ ref, object: { sha: c.actual } }]);
});

it.each([false, true])('requires current-base CI while retaining decisions (scoped=%s)', async scoped => {
  if (scoped) {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    onTestFinished(() => clock.mockRestore());
  }
  const beta = scoped ? scopeDeliveryFixture(vi.mocked(child.execFileSync)) : undefined;
  const scopedTransport = vi.mocked(child.execFileSync).getMockImplementation()!;
  const c = candidate();
  if (beta) expect(() => runTaskVerb(beta, data.actors.coordinator, { command: 'deliver', projectId: beta.id, issue: 8, pr: 17 })).toThrow('routing owners alpha:');
  c.f.pull.base.sha = 'd'.repeat(40);
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ci-dispatch');
  expect(mergeCalls()).toHaveLength(0);
  expect(c.f.state().progress).toEqual(c.before.progress);
  expect(c.f.state().decisions).toEqual(c.before.decisions);
  c.observed.display_title = mergeResultTitle('17', c.merge, c.head, c.f.pull.base.sha, false);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => String(args[1]?.[1]).includes('/branches/main') ? JSON.stringify({ commit: { sha: c.f.pull.base.sha } }) : transport(...args));
  if (!scoped) return expectCoordinatorDelivery();
  await verifyScopedReplay(c);
  vi.mocked(child.execFileSync).mockImplementation(scopedTransport);
  completePeerDelivery(beta!, c, vi.mocked(child.execFileSync));
});


it('detects and records a base move after the final observation without pretending to prevent the merge', () => {
  const c = candidate();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  const originalBase = c.f.pull.base.sha;
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] !== 'pr') return transport(command, args, options);
    const result = transport(command, args, options);
    c.f.pull.base.sha = 'f'.repeat(40);
    return result;
  });
  const result = run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(result).toMatchObject({ merged: true, closed: true, verification: { status: 'mismatch', expectedBase: originalBase, actualParent: c.f.pull.base.sha } });
  expect(result.next).toContain('Inspect push CI for the delivery branch');
  expect(c.f.state().deliveryVerification).toMatchObject(result.verification!);
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('WARNING: merged PR #17'));
  expect(run('deliver', { pr: 17 }, data.actors.coordinator).verification).toEqual(result.verification);
  expect(mergeCalls()).toHaveLength(1);
});

it('refuses the merge effect when observed-base intent cannot be persisted', () => {
  const c = candidate();
  const save = issueState.saveIssueFacts;
  const interrupted = vi.spyOn(issueState, 'saveIssueFacts').mockImplementation((...args) => {
    if (args[0].deliveryVerification?.status === 'pending') throw new Error('intent persistence failed');
    save(...args);
  });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('intent persistence failed');
  interrupted.mockRestore();
  expect(c.f.pull.merged).toBe(false);
  expect(mergeCalls()).toHaveLength(0);
  expect(c.f.issues.get(8)!.state).toBe('open');
});

it.each(['result', 'decision', 'requirements'])('does not bypass required %s evidence when recovering a merged PR', kind => {
  const c = candidate();
  Object.assign(c.f.pull, { merged: true, state: 'closed' });
  const state = c.f.state();
  if (kind === 'result') state.progress!.outcomes![0].verdict = 'failed';
  if (kind === 'decision') state.decisions[0].verdict = 'failed';
  c.f.setState(state);
  if (kind === 'requirements') c.f.issues.get(8)!.body += '\nChanged requirements';
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Merged recovery blocked');
  expect(c.f.issues.get(8)!.state).toBe('open');
  expect(mergeCalls()).toHaveLength(0);
});

it('names redispatch after a failed merge regenerates the merge commit and retains head evidence', async () => {
  const c = { ...candidate(), regenerated: 'f'.repeat(40) };
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] === 'pr') {
      c.f.pull.merge_commit_sha = c.regenerated;
      throw Object.assign(new Error('merge rejected'), { stderr: 'workflow without workflow scope' });
    }
    return transport(command, args, options);
  });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('If GitHub regenerated the merge commit');
  expect(c.f.state()).toMatchObject({ decisions: c.before.decisions, progress: c.before.progress,
    deliveryVerification: { status: 'pending', testedMerge: c.merge } });
  const observe = vi.mocked(api.ciApi).getMockImplementation()!;
  vi.mocked(api.ciApi).mockImplementation(endpoint => endpoint.endsWith('/commits/' + c.regenerated)
    ? { sha: c.regenerated, parents: [{ sha: c.f.pull.base.sha }, { sha: c.head }] } : observe(endpoint));
  const status = await cliJson(c, 'task-status');
  expect(status).toHaveProperty('ci.status', 'no-run');
  expect(status).toHaveProperty('next', expect.stringContaining('CI operator:'));
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ci-dispatch');
  c.observed.display_title = mergeResultTitle('17', c.regenerated, c.head, c.f.pull.base.sha, false);
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (String(args?.[1]).endsWith('/commits/' + c.regenerated)) return JSON.stringify(commits.githubCommitResponse(c.regenerated, [c.f.pull.base.sha, c.head], c.f.pull.base.sha));
    if (args?.[0] === 'pr') { c.f.pull.merged = true; c.f.pull.merge_commit_sha = c.actual; return ''; }
    return transport(command, args, options);
  });
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true,
    verification: { status: 'matched', testedTree: c.f.pull.base.sha, actualTree: c.f.pull.base.sha } });
});

it('direct deliver obtains and waits for current-base CI only for its candidate, retaining decisions', async () => {
  const c = candidate();
  c.f.config.roles.shipper = { ...c.f.config.roles.coordinator, permissions: ['github.update', 'delivery.execute'] };
  const actor = { role: 'shipper', sessionId: 'delivery-session' };
  c.f.pull.base.sha = 'd'.repeat(40);
  let finish!: () => void;
  const queued = vi.spyOn(ci, 'queueCi').mockImplementation(async () => {
    await new Promise<void>(resolve => { finish = resolve; });
    c.observed.display_title = mergeResultTitle('17', c.merge, c.head, c.f.pull.base.sha, false);
    return ciSnapshot(c.f.config, { project: 'example', sha: c.head, pr: '17' });
  });
  const waiting = deliverWithCi(c.f.config, actor, { command: 'deliver', projectId: 'example', issue: 8, pr: 17 });
  const [started] = deliverySteps(c.f.config);
  expect(started).toMatchObject({ issue: 8, pr: 17, sha: c.head, step: 'start', scope: 'single' });
  expect(queued).toHaveBeenCalledExactlyOnceWith(c.f.config, 'example', 17, c.head, c.f.pull.head.ref);
  expect(localDeliveries(c.f.config)).toMatchObject([{ pr: 17, head: c.head }]);
  expect(mergeCalls()).toHaveLength(0);
  finish();
  expect(await waiting).toMatchObject({ merged: true, closed: true, head: c.head });
  expect(localDeliveries(c.f.config)).toEqual([]);
  expect(c.f.state().progress).toEqual(c.before.progress);
  expect(c.f.state().decisions).toEqual(c.before.decisions);
  expect(mergeCalls()).toHaveLength(1);
  await deliverWithCi(c.f.config, actor, { command: 'deliver', projectId: 'example', issue: 8, pr: 17 });
  expect(queued).toHaveBeenCalledTimes(1);
  expect(deliverySteps(c.f.config).map(({ step, attempt }) => [step, attempt])).toEqual(
    ['start', 'candidate-green', 'merged'].map(step => [step, started.attempt]));
});

it('direct deliver refuses missing decisions and foreign identity before requesting CI', async () => {
  const c = candidate();
  const queued = vi.spyOn(ci, 'queueCi');
  const input = { command: 'deliver', projectId: 'example', issue: 8, pr: 17 };
  const state = c.f.state(); state.decisions[0].verdict = 'failed'; c.f.setState(state);
  await expect(deliverWithCi(c.f.config, data.actors.coordinator, input)).rejects.toThrow('reviewer-8');
  await expect(deliverWithCi(c.f.config, data.actors.implementer, input)).rejects.toThrow('Forbidden: delivery.execute');
  await expect(deliverWithCi(c.f.config, data.actors.coordinator, { command: 'task-start', projectId: 'example', issue: 8 })).rejects.toThrow('Delivery CI requires deliver');
  expect(queued).not.toHaveBeenCalled();
  expect(mergeCalls()).toHaveLength(0);
});

it('publishes direct delivery JSON after waiting and preserves head-policy delivery', async () => {
  const c = candidate();
  const queue = vi.spyOn(ci, 'queueCi').mockResolvedValue(ciSnapshot(c.f.config, { project: 'example', sha: c.head, pr: '17' }));
  c.f.config.delivery = { ...c.f.config.delivery, freshness: 'merge-result' };
  expect(await cliJson(c, 'deliver', ['--role', 'coordinator', '--session', 'director', '--pr', '17'])).toMatchObject({ merged: true, closed: true, head: c.head });
  expect(queue).toHaveBeenCalledTimes(1);
  c.f.config.githubReadiness!.delivery = { freshness: 'head-contains-base' };
  expect(await deliverWithCi(c.f.config, data.actors.coordinator, { command: 'deliver', projectId: 'example', issue: 8, pr: 17 })).toMatchObject({ merged: true, closed: true });
  expect(queue).toHaveBeenCalledTimes(1);
});

it('direct deliver rejects draft candidates and failed CI without merging', async () => {
  const c = candidate();
  const queue = vi.spyOn(ci, 'queueCi').mockResolvedValue({ ...ciSnapshot(c.f.config, { project: 'example', sha: c.head, pr: '17' }), status: 'failure' });
  const input = { command: 'deliver', projectId: 'example', issue: 8, pr: 17 };
  c.f.pull.draft = true;
  await expect(deliverWithCi(c.f.config, data.actors.coordinator, input)).rejects.toThrow('open, ready PR');
  expect(queue).not.toHaveBeenCalled();
  c.f.pull.draft = false;
  c.f.pull.state = 'closed';
  await expect(deliverWithCi(c.f.config, data.actors.coordinator, input)).rejects.toThrow('open, ready PR');
  c.f.pull.state = 'open';
  delete (c.f.pull.head as { ref?: string }).ref;
  await expect(deliverWithCi(c.f.config, data.actors.coordinator, input)).rejects.toThrow('ci-status');
  expect(queue).toHaveBeenCalledTimes(1);
  expect(localDeliveries(c.f.config)).toEqual([]);
  expect(mergeCalls()).toHaveLength(0);
});

async function verifyScopedReplay(c: ReturnType<typeof candidate>) {
  const issue = c.f.issues.get(8)!;
  const execute = vi.mocked(child.execFileSync);
  const transport = execute.getMockImplementation()!;
  const readyLabel = '/issues/8/labels/alpha%3Aready';
  execute.mockImplementation((...args) => {
    if (String(args[1]?.[1]).endsWith(readyLabel) && args[1]?.includes('DELETE')) throw new Error('Deferred scoped label cleanup');
    return transport(...args);
  });
  const input = { command: 'deliver', projectId: c.f.config.id, issue: 8, pr: 17 };
  const result = runTaskVerb(c.f.config, data.actors.coordinator, input);
  expect(result).toMatchObject({ merged: true, closed: true, refreshError: { target: 'issue' } });
  expect(issue.labels.map(label => label.name)).toEqual(['alpha:ready', 'alpha:i247-managed', 'customer']);
  execute.mockImplementation(transport);
  const state = c.f.state();
  const invoke = () => cliJson(c, 'deliver', ['--role', 'coordinator', '--session', 'director', '--pr', '17']);
  const writes = (from: number) => execute.mock.calls.slice(from).flatMap(([program, args, options]) =>
    program === 'gh' && args && githubRequest(args, String(options?.input ?? '')).mutation ? [args[1]] : []);
  const deferred = execute.mock.calls.length;
  expect(await invoke()).toMatchObject({ merged: true, closed: true, refreshError: null });
  expect(writes(deferred)).toEqual([expect.stringContaining(readyLabel)]);
  const completed = execute.mock.calls.length;
  expect(await invoke()).toMatchObject({ merged: true, closed: true, head: c.head });
  expect(writes(completed)).toEqual([]);
  await verifyReplayRefusals(c, invoke);
  expect(writes(completed)).toEqual([]);
  expect(c.f.state()).toEqual(state);
  expect(issue.labels).toEqual([{ name: 'alpha:i247-managed' }, { name: 'customer' }]);
  expect(c.f.issues.get(11)!.labels).toEqual([{ name: 'beta:ready' }]);
}

async function cliJson(c: ReturnType<typeof candidate>, command: string, flags: string[] = []): Promise<unknown> {
  const { runCli } = await import('../../src/cli/cli.js');
  const { writeFileSync } = await import('node:fs');
  const config = structuredClone(c.f.config);
  restoreLogicalLabels(config);
  writeFileSync(fixtureFile.path, JSON.stringify(config));
  const output = vi.fn<(text: string) => void>();
  await runCli([command, '--config', fixtureFile.path, '--issue', '8', '--format', 'json', ...flags], output);
  return JSON.parse(output.mock.calls[0][0]);
}

function labelsDeliveryFixture() {
  const c = candidate();
  c.f.config.tasks.driver = 'labels';
  c.f.config.priorities = [{ name: 'critical', blocksOtherDeliveries: true }];
  c.f.issues.get(8)!.labels.push({ name: 'type:Task' });
  const peer = c.f.issues.get(11)!;
  peer.state = 'closed';
  peer.labels.push({ name: 'priority:critical' });
  const inventoryReads: string[] = [];
  for (const issue of c.f.issues.values()) Object.assign(issue, { node_id: `issue-${issue.number}` });
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.includes('/issues?state=all')) {
      inventoryReads.push(c.f.pull.merged ? 'promotion' : 'admission');
      return JSON.stringify([...c.f.issues.values()]);
    }
    return transport(command, args, options);
  });
  return { ...c, peer, inventoryReads };
}

it('scans labels priority once before delivery with existing green merge-result CI', async () => {
  const c = labelsDeliveryFixture();
  expect(await deliverWithCi(c.f.config, data.actors.coordinator, { command: 'deliver', projectId: 'example', issue: 8, pr: 17 })).toMatchObject({ merged: true, closed: true, head: c.head, verification: { status: 'matched' } });
  expect(c.inventoryReads).toEqual(['admission', 'promotion']);
});

it('reobserves labels priority after waiting for merge-result CI', async () => {
  const c = labelsDeliveryFixture();
  vi.spyOn(ci, 'queueCi').mockImplementation(async (_config, _project, _pr, _sha, _ref, _onRun, admit) => {
    admit?.(false);
    await Promise.resolve();
    c.peer.state = 'open';
    return ciSnapshot(c.f.config, { project: 'example', sha: c.head, pr: '17' });
  });
  await expect(deliverWithCi(c.f.config, data.actors.coordinator, { command: 'deliver', projectId: 'example', issue: 8, pr: 17 })).rejects.toThrow('Delivery blocked by priority: #11');
  expect(c.inventoryReads).toEqual(['admission', 'admission']);
  expect(mergeCalls()).toHaveLength(0);
});


it('executes the documented batch route gates through product acceptance and verified merge', () => {
  const f = useDocumentedConfig('batch-with-acceptance');
  assign('implementer', data.actors.implementer.sessionId);
  run('task-start');
  run('task-impl', { pr: 17, summary: 'Documented batch candidate' });
  assign();
  review();
  f.pull.draft = false;
  wireMergeCandidate(f, vi.mocked(child.execFileSync));
  const deliver = () => run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(deliver).toThrow(/accept|TASK-ACCEPT/i);
  expect(mergeCalls()).toHaveLength(0);
  assign('acceptor');
  decide('acceptor', 'approve');
  expect(deliver()).toMatchObject({ merged: true, closed: true, head: data.candidateSha });
  expect(mergeCalls()).toHaveLength(1);
});
