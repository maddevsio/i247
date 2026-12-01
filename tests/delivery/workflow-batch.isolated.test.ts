import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as revisions from '../../src/ci/ci-merge-result.js';
import * as ci from '../../src/ci/ci.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { deliverAcceptedWorkflowBatch, stageAcceptedWorkflowDelivery } from '../../src/delivery/workflow-batch.js';
import * as native from '../../src/github/github-process.js';
import * as forge from '../../src/pr/pr-observation.js';
import * as approvals from '../../src/publication/workflow-decisions.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate } from '../../src/runtime/management-state.js';
import * as fields from '../../src/task/task-delivery-verbs.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';

vi.mock('node:child_process', { spy: true });
vi.mock('../../src/github/github-process.js', { spy: true });

const sha = (digit: string) => digit.repeat(40);
const base = sha('a'), tested = sha('b'), tree = sha('c');
const coordinator = { threadId: 'coordinator', environment: 'fixture' };
const actor = { role: 'dispatcher', sessionId: coordinator.threadId };
const work = [1, 2, 3].map(pr => ({ pr, issue: 870 + pr, head: sha(String(pr)), prefix: sha(String(pr + 3)), merged: sha(String(pr + 6)) }));

async function setup({ config, path }: Parameters<Parameters<typeof withStartupFixture>[0]>[0]) {
  const contract = selectFixtureDecisionRoles(config, { issue: 871, environment: coordinator.environment, project: 'fixture', scopeLabel: 'approved' });
  const management = config.t3!.management!;
  delete management.params.issue;
  management.exclusiveAssignmentAuthority = true;
  config.tasks.maxActive = work.length;
  config.delivery = { ...config.delivery, freshness: 'merge-result', batch: { max: work.length },
    queue: { ...config.delivery.queue, ciPollIntervalMs: 1 } };
  config.roles.implementer = { permissions: ['work.submit'], profile: config.roles.dispatcher.profile };
  config.roles.dispatcher.permissions.push('delivery.execute');
  config.topology.actors = { implementer: { placement: "standalone" }, ...config.topology.actors };
  const parent = 'management';
  const key = managementKey(path);
  writeFileSync(path, stringify(config));
  await recordManagementRun(config, key, () => ({ runId: parent, workflow: 'i247-management', status: 'running' }));
  const items = [];
  for (const item of work) {
    const assignment = (await recordQueueAssignment(config, key, {
      parent, issue: item.issue, checkpoint: String(item.issue), coordinator,
    }, () => ({ requirements: 'approved scope', external: [] })))!;
    const worker = { threadId: `worker-${item.issue}`, environment: coordinator.environment };
    await bindWorkflowImplementer(config, key, assignment, worker);
    const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { pr: item.pr, head: item.head, repository: contract.repository });
    items.push({ assignment, candidate, approval: { base, tested } });
  }
  return { items, repository: contract.repository, writer: contract.bodyWriter };
}

function transport(repository: string, writer: string, stop: () => void) {
  const state = { base, ref: '', batch: '', dispatched: false, pausesAfterClose: false, ciFailed: false, draft: 0, lostMerge: 0 };
  const parents = new Map<string, string>();
  const merges: number[] = [], closes: number[] = [];
  const read = vi.spyOn(forge, 'github').mockImplementation(endpoint => {
    if (endpoint === 'user') return { login: writer };
    const item = work.find(({ pr, issue }) => endpoint.endsWith(`/pulls/${pr}`) || endpoint.endsWith(`/issues/${issue}`));
    if (item) return endpoint.includes('/issues/') ? { state: closes.includes(item.issue) ? 'closed' : 'open', body: 'Approved' }
      : { number: item.pr, merged: merges.includes(item.pr), draft: state.draft === item.pr, state: merges.includes(item.pr) ? 'closed' : 'open',
        merge_commit_sha: merges.includes(item.pr) ? item.merged : null, body: `Closes #${item.issue}`,
        base: { ref: 'main', repo: { full_name: repository } }, head: { sha: item.head, ref: `i247/issue-${item.issue}`, repo: { full_name: repository } } };
    if (endpoint.includes('/git/matching-refs/')) return state.ref && endpoint.includes('/i247/batch/') ? [{ ref: state.ref, object: { sha: state.batch } }] : [];
    if (endpoint.includes('/git/ref/heads/')) return { object: { sha: state.batch } };
    if (endpoint.endsWith('/branches/main')) return { protected: true, commit: { sha: state.base } };
    if (endpoint.includes('/branches/')) return { protected: true, commit: { sha: base } };
    const commit = endpoint.split('/').at(-1)!;
    return { sha: commit, commit: { tree: { sha: tree } }, parents: [{ sha: parents.get(commit) ?? base }] };
  });
  const write = vi.mocked(native.githubExec).mockImplementation((_command, args) => {
    switch (args[0]) {
      case 'push':
        [state.batch, state.ref] = String(args.at(-1)).split(':');
        if (!state.batch) state.ref = '';
        break;
      case 'workflow':
        state.dispatched = true;
        break;
      case 'pr': {
        const item = work.find(row => row.pr === Number(args[2]))!;
        expect(args).toContain(item.head);
        merges.push(item.pr);
        parents.set(item.merged, state.base);
        state.base = item.merged;
        if (state.lostMerge === item.pr) throw new Error('merge response lost');
        break;
      }
      case 'issue':
        closes.push(Number(args[2]));
        if (state.pausesAfterClose) stop();
        break;
      default:
        throw new Error(`Unexpected mutation ${args.join(' ')}`);
    }
    return '';
  });
  return { state, read, write, merges, closes };
}

function mockEvidence(state: ReturnType<typeof transport>['state']) {
  const check = { status: 'success', base, tested, reason: 'green', run: 'ci', wait: false, waitMs: 1, waitMaxMs: 1,
    timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 } as const;
  vi.spyOn(approvals, 'checkWorkflowDeliveryAdmission').mockResolvedValue({ ci: check, review: 'review', acceptance: 'acceptance' });
  vi.spyOn(approvals, 'checkWorkflowBatchApprovals').mockResolvedValue({ review: 'review', acceptance: 'acceptance' });
  vi.spyOn(ci, 'ciSnapshot').mockImplementation((_config, request) => {
    const conclusion = state.ciFailed ? 'failure' : 'success';
    return { ...nativeCiEvidence(), identity: 'head', tested_sha: request.sha!, candidate_sha: request.sha!,
      status: state.dispatched ? conclusion : 'no-run', run: state.dispatched ? nativeCiEvidence().run : null };
  });
  vi.spyOn(revisions, 'observeBaseBranch').mockImplementation(() => state.base);
  vi.spyOn(revisions, 'observeMergeResult').mockImplementation((_root, input) => ({
    head: input.sha!, base: state.base, merge: tested, ref: 'main', pr: Number(input.pr),
  }));
  vi.spyOn(fields, 'requireDeliveryTaskFields').mockImplementation(() => {});
  vi.spyOn(forge, 'githubPages').mockReturnValue([]);
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    if (args?.[0] === 'merge-tree') return tree;
    if (args?.[0] === 'commit-tree') return work.find(item => item.head === args[5])!.prefix;
    return '';
  });
}

it('tests one exact batch, honors STOP after the first closure, and resumes without duplicate writes', async () => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    const { path, config } = fixture;
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      const { state, write, merges, closes } = transport(repository, writer, () => database.exec('INSERT INTO management_stop VALUES (1, 1)'));
      mockEvidence(state);
      for (const item of items) expect(await stageAcceptedWorkflowDelivery(path, actor, item)).toBe(true);
      state.pausesAfterClose = true;
      await expect(deliverAcceptedWorkflowBatch(path, actor, items[0])).rejects.toThrow('STOP is active');
      expect(merges).toEqual([1]);
      expect(closes).toEqual([871]);
      database.exec('DELETE FROM management_stop');
      state.pausesAfterClose = false;
      for (const item of items) await expect(deliverAcceptedWorkflowBatch(path, actor, item)).resolves.toMatchObject({ status: 'delivered' });
      expect(merges).toEqual([1, 2, 3]);
      expect(closes).toEqual([871, 872, 873]);
      const runs = write.mock.calls.filter(([, args]) => args[0] === 'workflow');
      expect(runs).toHaveLength(1);
      expect(runs[0][1]).toContain(`expected_sha=${work[2].prefix}`);
      expect(state.ref).toBe('');
      expect(database.prepare('SELECT DISTINCT batch_candidate, batch_run, completed FROM workflow_delivery').all()).toEqual([
        { batch_candidate: work[2].prefix, batch_run: nativeCiEvidence().run!.html_url, completed: 1 },
      ]);
    } finally { database.close(); }
  });
});

it.each([
  { draft: 2, ciFailed: false, stages: 2 },
  { draft: 0, ciFailed: true, stages: 3 },
])('uses independent serial CI when a draft prevents composition or batch CI fails (%o)', async ({ draft, ciFailed, stages }) => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    const { path } = fixture;
    const { state, merges, closes } = transport(repository, writer, vi.fn());
    mockEvidence(state);
    Object.assign(state, { draft, ciFailed });
    for (const item of items.slice(0, stages)) await stageAcceptedWorkflowDelivery(path, actor, item);
    await expect(deliverAcceptedWorkflowBatch(path, actor, items[0])).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1]);
    expect(closes).toEqual([871]);
    expect(state.dispatched).toBe(ciFailed);
    expect(state.ref).toBe('');
  });
});

it('recovers a lost second merge response against the original tested prefix', async () => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    const run = (index: number) => deliverAcceptedWorkflowBatch(fixture.path, actor, items[index]);
    const { state, write, merges, closes } = transport(repository, writer, vi.fn());
    mockEvidence(state);
    for (const item of items) await stageAcceptedWorkflowDelivery(fixture.path, actor, item);
    state.lostMerge = 2;
    await expect(run(1)).rejects.toThrow('inspect task-status and PR merge state');
    expect(merges).toEqual([1, 2]);
    expect(closes).toEqual([871]);
    await expect(run(2)).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1, 2, 3]);
    expect(closes).toEqual([871, 872, 873]);
    expect(write.mock.calls.filter(([, args]) => args[0] === 'workflow')).toHaveLength(1);
  });
});

it('retains one-candidate delivery when the configured batch limit is one', async () => {
  await withStartupFixture(async fixture => {
    const { items } = await setup(fixture);
    fixture.config.delivery.batch = { max: 1 };
    writeFileSync(fixture.path, stringify(fixture.config));
    expect(await stageAcceptedWorkflowDelivery(fixture.path, actor, items[0])).toBe(false);
  });
});

it('caps a batch after filtering a candidate whose decision revision is stale', async () => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    fixture.config.delivery.batch = { max: 2 };
    writeFileSync(fixture.path, stringify(fixture.config));
    const { state, merges } = transport(repository, writer, vi.fn());
    mockEvidence(state);
    const stale = { ...items[0], approval: { ...items[0].approval, tested: sha('d') } };
    for (const item of [stale, ...items.slice(1)]) await stageAcceptedWorkflowDelivery(fixture.path, actor, item);
    await expect(deliverAcceptedWorkflowBatch(fixture.path, actor, items[1])).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([2, 3]);
  });
});

it('keeps the batch plan and refuses all merges when the successful observation names another revision', async () => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    const { state, merges, closes } = transport(repository, writer, vi.fn());
    mockEvidence(state);
    vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), tested_sha: sha('e') });
    await stageAcceptedWorkflowDelivery(fixture.path, actor, items[0]);
    await stageAcceptedWorkflowDelivery(fixture.path, actor, items[1]);
    await expect(deliverAcceptedWorkflowBatch(fixture.path, actor, items[0])).rejects.toThrow('does not identify the retained batch candidate');
    expect(merges).toEqual([]);
    expect(closes).toEqual([]);
    expect(state.ref).toContain('i247/batch/');
  });
});
