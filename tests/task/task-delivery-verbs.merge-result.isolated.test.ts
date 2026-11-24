import { mergeCheckSteps } from '../fixtures/ci-evidence.js';
import { localDeliveries } from '../../src/delivery/delivery-marker.js';
import { fixtureFile, expectCoordinatorDelivery, assign, configured, data, decide, mergeCalls, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as ci from '../../src/ci/queue-ci.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import { deliverWithCi } from '../../src/task/task-delivery-ci.js';
import * as commits from '../fixtures/github-commit-response.js';
import * as child from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/ci-api.js';
import { mergeResultTitle } from '../../src/ci/ci-merge-result.js';

beforeEach(() => {
  const role = verbState.f.config.roles.coordinator;
  role.permissions = [...new Set([...role.permissions, 'delivery.execute' as const])];
});

function candidate(short = false) {
  const f = verbState.f;
  const state = f.state();
  state.assignment!.scope = ['SCOPE', 'REVIEW', 'ACCEPTANCE'];
  f.setState(state);
  const settings = configured();
  settings.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'Merge CI', source: 'ci', next: 'Run merge CI', requiredForDelivery: true });
  assign(); review(); assign('acceptor'); decide(); assign('business'); decide('business');
  f.pull.draft = false;
  f.config.delivery = { ...f.config.delivery, freshness: 'merge-result' };
  settings.delivery = { freshness: 'merge-result' };
  const merge = 'c'.repeat(40), actual = 'e'.repeat(40), base = data.previousSha;
  f.pull.base.sha = base;
  f.pull.merge_commit_sha = merge;
  f.ciSpy.mockRestore();
  const native = data.nativeCiEvidence();
  const observed = { ...native.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, f.pull.head.sha, base, short) };
  vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint.endsWith(`/commits/${f.pull.head.sha}`)) return { commit: { committer: { date: observed.created_at } } };
    if (endpoint.includes('/matching-refs/')) return [];
    if (endpoint.endsWith('/pulls/17')) return f.pull;
    if (endpoint.includes('/branches/')) return { commit: { sha: f.pull.base.sha } };
    if (endpoint.endsWith(`/commits/${merge}`)) return { sha: merge, parents: [{ sha: f.pull.base.sha }, { sha: f.pull.head.sha }] };
    if (endpoint.includes('/runs?')) return { total_count: 1, workflow_runs: [observed] };
    if (endpoint.endsWith('/runs/42')) return observed;
    return { total_count: 1, jobs: native.jobs.map(job => ({ ...job, steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', merge, f.pull.head.sha, base, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] })) };
  });
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => {
    const endpoint = String(args[1]?.[1]);
    if (endpoint.includes('/compare/')) return JSON.stringify({ behind_by: 3 });
    if (endpoint.endsWith('/branches/main')) return JSON.stringify({ commit: { sha: f.pull.base.sha } });
    if (endpoint.endsWith(`/commits/${merge}`)) return JSON.stringify(commits.githubCommitResponse(merge, [f.pull.base.sha, f.pull.head.sha], base));
    if (endpoint.endsWith(`/commits/${actual}`)) return JSON.stringify(commits.githubCommitResponse(actual, [f.pull.base.sha], base));
    if (args[1]?.[0] === 'pr') {
      expect(f.state().deliveryVerification).toMatchObject({ status: 'pending', expectedBase: f.pull.base.sha, testedMerge: merge });
      f.pull.merge_commit_sha = actual;
    }
    return transport(...args);
  });
  return { f, observed, merge, actual, before: f.state(), head: f.pull.head.sha };
}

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

it('refuses old-base CI, retaining decisions until only CI becomes current', () => {
  const c = candidate();
  c.f.pull.base.sha = 'd'.repeat(40);
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ci-dispatch');
  expect(mergeCalls()).toHaveLength(0);
  expect(c.f.state().progress).toEqual(c.before.progress);
  expect(c.f.state().decisions).toEqual(c.before.decisions);
  c.observed.display_title = mergeResultTitle('17', c.merge, c.head, c.f.pull.base.sha, false);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => String(args[1]?.[1]).includes('/branches/main') ? JSON.stringify({ commit: { sha: c.f.pull.base.sha } }) : transport(...args));
  expectCoordinatorDelivery();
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
  expect(result.next).toContain('Full main-push CI runs');
  expect(c.f.state().deliveryVerification).toMatchObject(result.verification!);
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('WARNING: merged PR #17'));
  expect(run('deliver', { pr: 17 }, data.actors.coordinator).verification).toEqual(result.verification);
  expect(mergeCalls()).toHaveLength(1);
});

it('refuses the merge effect when observed-base intent cannot be persisted', () => {
  const c = candidate();
  c.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/issues/8')) throw new Error('intent persistence failed'); });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('intent persistence failed');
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

it('preserves optional criteria while recovering required evidence for an already-merged PR', () => {
  const c = candidate();
  c.f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'OPTIONAL', meaning: 'Optional report', source: 'result', next: 'Optional', requiredForDelivery: false });
  Object.assign(c.f.pull, { merged: true, state: 'closed' });
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expectCoordinatorDelivery();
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

async function cliJson(c: ReturnType<typeof candidate>, command: string, flags: string[] = []): Promise<unknown> {
  const { runCli } = await import('../../src/cli/cli.js');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(fixtureFile.path, JSON.stringify(c.f.config));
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
