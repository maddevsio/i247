import * as graphql from '../../src/github/graphql.js';
import { admitManagementQueueIssue, observeManagementQueue } from '../../src/task/workflow-task-admission.js';
import { writeQueueSelection } from '../fixtures/workflow-implementation/journal.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseDocument } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as dispatch from '../../src/ci/queue-ci.js';
import * as merge from '../../src/ci/merge-result.js';
import { checkWorkflowCi } from '../../src/ci/workflow-ci.js';
import { loadConfig } from '../../src/config/file.js';
import { deliverAssignedWorkflowTask, prepareProjectWorkflowMerge } from '../../src/delivery/workflow-delivery.js';
import { pendingWorkflowDelivery } from '../../src/delivery/workflow-delivery-state.js';
import * as github from '../../src/pr/observation.js';
import * as comments from '../../src/publication/workflow-decision-comment.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate, saveWorkflowDecision, updateManagement } from '../../src/runtime/management-state.js';
import { makeBaseMerge } from '../ci/fixtures/clean-base-git.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

const repository = 'example-org/labels-ci';
const worker = { threadId: 'worker', environment: 'fixture' };
const owner = { role: 'coordinator', sessionId: 'coordinator' };
const docs = 'Approved documentation change.';
const projectMerge = 'd'.repeat(40);
const pr = 17;
const issue = 878;

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

type Startup = Parameters<Parameters<typeof withStartupFixture>[0]>[0];
type Mode = Parameters<typeof makeBaseMerge>[1];

async function configure({ config: original, path, root }: Startup, mode: Mode, optIn = true) {
  const git = makeBaseMerge(root, mode);
  const yaml = declarativeStartupYaml(original, { environmentId: worker.environment, ref: 'i247-management', project: 'fixture', taskBase: 'main' });
  yaml.setIn(['delivery', 'freshness'], 'head-contains-base');
  yaml.setIn(['delivery', 'carryCiAcrossCleanBaseMerge'], optIn);
  yaml.setIn(['tasks', 'driver'], 'labels');
  yaml.setIn(['githubReadiness', 'repository'], repository);
  yaml.setIn(['githubReadiness', 'ciSource', 'repository'], repository);
  yaml.setIn(['githubReadiness', 'bodyWriter'], 'writer');
  yaml.setIn(['githubReadiness', 'testFixture'], true);
  writeFileSync(path, String(yaml));
  const config = loadConfig(path);
  const boundary = controlledGitHub(config, git);
  const assignment = await admitLabelsTask(root, path, config, boundary.task);
  const key = managementKey(path);
  await bindWorkflowImplementer(config, key, assignment, worker);
  const previous = await recordWorkflowCandidate(config, key, assignment, worker, { repository, pr, head: git.source });
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository, pr, head: git.head }, previous);
  return { assignment, key, candidate, config, path, git, boundary };
}

async function admitLabelsTask(root: string, path: string, config: ReturnType<typeof loadConfig>,
  task: ReturnType<typeof controlledGitHub>['task']) {
  const key = managementKey(path);
  const run = { runId: 'run', workflow: 'i247-management', status: 'running' };
  await recordManagementRun(config, key, () => run);
  const page = <T>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
  vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: {
    activeLabel: { id: 'active' }, active: page([]), issues: page([{ ...task, url: task.html_url, labels: page(task.labels) }]),
  } });
  const observed = await observeManagementQueue(path, run.runId, null);
  expect(observed.candidates).toEqual([issue]);
  vi.stubEnv('T3CODE_HOME', root);
  const coordinator = { threadId: owner.sessionId, environment: worker.environment };
  const step = 'queue-1-select';
  writeQueueSelection(root, run, coordinator, step, [issue]);
  const assignment = await admitManagementQueueIssue(path, {
    parent: run.runId, step, coordinator, issue, candidates: observed.candidates, slots: observed.slots!,
  });
  expect(assignment?.run).toBe('run/issue-878');
  return assignment!;
}

function controlledGitHub(config: ReturnType<typeof loadConfig>, git: ReturnType<typeof makeBaseMerge>) {
  const state = { merged: false, changedScope: false, wrongTree: false };
  const task = { number: issue, node_id: 'issue', html_url: `https://github.com/${repository}/issues/${issue}`,
    body: docs, labels: [{ name: config.policy.taskReadyLabel }, { name: 'type:Task' }] };
  vi.spyOn(github, 'githubPages').mockReturnValue([]);
  vi.spyOn(github, 'github').mockImplementation(endpoint => {
    if (endpoint === 'user') return { login: 'writer' };
    if (endpoint.endsWith(`/issues/${issue}`)) return { ...task, body: state.changedScope ? 'Different requirements.' : task.body, state: state.merged ? 'closed' : 'open' };
    if (endpoint.endsWith(`/pulls/${pr}`)) return {
      number: pr, state: state.merged ? 'closed' : 'open', merged: state.merged, draft: false, body: `Closes #${issue}`,
      merge_commit_sha: state.merged ? projectMerge : null,
      head: { ref: `i247/issue-${issue}`, sha: git.head, repo: { full_name: repository } },
      base: { ref: 'main', repo: { full_name: repository } },
    };
    if (endpoint.includes('/commits/')) return { sha: endpoint.split('/').at(-1), parents: [{ sha: git.base }], commit: { tree: { sha: state.wrongTree && endpoint.endsWith(projectMerge) ? projectMerge : git.tree } } };
    if (endpoint.includes('/branches/')) return { protected: true, commit: { sha: git.head } };
    if (endpoint.includes('/git/matching-refs/')) return [];
    throw new Error(`Unexpected GitHub read: ${endpoint}`);
  });
  vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(git.base);
  vi.spyOn(github, 'baseBehind').mockReturnValue(0);
  const earlier = { ...nativeCiEvidence(), status: 'success' as const, identity: 'head' as const, candidate_sha: git.source, tested_sha: git.source };
  const current = { ...earlier, pr: String(pr), status: 'no-run' as const, run: null, candidate_sha: git.head, tested_sha: git.head };
  const ciReads = vi.spyOn(ci, 'ciSnapshot').mockImplementation((_config, input) => input.sha === git.source ? earlier : current);
  const dispatchRun = vi.spyOn(dispatch, 'dispatchCi').mockReturnValue(current);
  return { state, ciReads, dispatchRun, task };
}

async function approve(cfg: Awaited<ReturnType<typeof configure>>) {
  const { config, key, assignment, candidate, git } = cfg;
  const revision = { base: git.base, tested: git.head };
  const publication = `https://github.com/${repository}/pull/${pr}#issuecomment-7`;
  vi.spyOn(comments, 'verifyWorkflowDecisionComment').mockReturnValue({ html_url: publication } as ReturnType<typeof comments.verifyWorkflowDecisionComment>);
  for (const [purpose, verdict] of [['review', 'approve'], ['acceptance', 'accept']] as const) {
    await saveWorkflowDecision(config, key, assignment, candidate, { purpose, verdict, revision,
      thread: { threadId: purpose, environment: worker.environment }, notes: 'Independent approval.' }, publication);
  }
}

it.each([false, true])('uses identical carried CI for project-merge admission or recording (%s)', async alreadyMerged => {
  await withStartupFixture(async fixture => {
    const cfg = await configure(fixture, 'clean');
    const { config, path, assignment, candidate, git } = cfg;
    const { state, dispatchRun } = cfg.boundary;
    const carryover = { sourceHead: git.source, sourceBase: git.original, sourceRun: nativeCiEvidence().run!.html_url };
    await expect(checkWorkflowCi(path, assignment, candidate, true)).resolves.toMatchObject({ status: 'success', tested: git.head, carryover });
    await expect(prepareProjectWorkflowMerge(path, owner, cfg)).rejects.toThrow('positive review');
    await approve(cfg);
    if (!alreadyMerged) await expect(prepareProjectWorkflowMerge(path, owner, cfg)).resolves.toBe(false);
    else expect(pendingWorkflowDelivery(config, path, cfg)).toBeNull();
    state.merged = true;
    await expect(deliverAssignedWorkflowTask(path, owner, assignment, candidate)).resolves.toMatchObject({
      closed: true, verification: { status: 'matched' }, ciCarryover: { ...carryover, targetHead: git.head, targetBase: git.base },
    });
    expect(pendingWorkflowDelivery(config, path, cfg)).toMatchObject({ completed: 1, carryover });
    expect(dispatchRun).not.toHaveBeenCalled();
  });
});

it.each([['overlap', true], ['changed tree', true], ['clean', false]] as const)('requests current CI for %s with opt-in %s', async (mode, enabled) => {
  await withStartupFixture(async fixture => {
    const cfg = await configure(fixture, mode, enabled);
    const { dispatchRun } = cfg.boundary;
    vi.mocked(github.baseBehind).mockReturnValueOnce(1);
    await expect(checkWorkflowCi(cfg.path, cfg.assignment, cfg.candidate, false)).resolves.toMatchObject({
      status: 'stale', rework: 'Merge the current origin/main into the candidate branch and submit the resulting head.',
    });
    await expect(checkWorkflowCi(cfg.path, cfg.assignment, cfg.candidate, true)).resolves.toMatchObject({ status: 'no-run' });
    expect(dispatchRun).toHaveBeenCalledOnce();
  });
});

async function recordingMerged(cfg: Awaited<ReturnType<typeof configure>>) {
  await approve(cfg);
  cfg.boundary.state.merged = true;
  return () => deliverAssignedWorkflowTask(cfg.path, owner, cfg.assignment, cfg.candidate);
}

it('requires exact current CI when recording an overlapping catch-up after merge', async () => {
  await withStartupFixture(async fixture => {
    const cfg = await configure(fixture, 'overlap');
    const { git, boundary: { ciReads, dispatchRun } } = cfg;
    const record = await recordingMerged(cfg);
    await expect(record()).rejects.toThrow('requires successful CI for its exact head');
    ciReads.mockReturnValue({ ...nativeCiEvidence(), identity: 'head', candidate_sha: git.head, tested_sha: git.head, status: 'success' });
    const delivered = await record();
    expect(delivered).toMatchObject({ closed: true, verification: { status: 'matched' } });
    expect(delivered).not.toHaveProperty('ciCarryover');
    expect(dispatchRun).not.toHaveBeenCalled();
  });
});

it('keeps the merged recording blocked on scope, ancestry and observed tree changes', async () => {
  await withStartupFixture(async fixture => {
    const cfg = await configure(fixture, 'clean');
    const { state } = cfg.boundary;
    const record = await recordingMerged(cfg);
    vi.mocked(github.baseBehind).mockReturnValueOnce(1);
    await expect(record()).rejects.toThrow('retained T3 delivery receipt');
    state.changedScope = true;
    await expect(record()).rejects.toThrow('approved requirements changed');
    state.changedScope = false;
    state.wrongTree = true;
    await expect(record()).rejects.toThrow('merge-parent verification mismatch');
    const config = parseDocument(readFileSync(cfg.path, 'utf8'));
    config.setIn(['githubReadiness', 'ciSource', 'repository'], 'another-org/untrusted');
    writeFileSync(cfg.path, String(config));
    await expect(record()).rejects.toThrow('No trusted CI workflow is configured for this candidate repository.');
  });
});

it('requires current CI if the source candidate or its successful run cannot be verified', async () => {
  await withStartupFixture(async fixture => {
    const cfg = await configure(fixture, 'clean');
    const { config, key, path, git, assignment, candidate } = cfg;
    const { ciReads, dispatchRun } = cfg.boundary;
    const noRun = { ...nativeCiEvidence(), identity: 'head' as const, status: 'no-run' as const,
      run: null, pr: String(pr), tested_sha: git.head, candidate_sha: git.head };
    ciReads.mockReturnValue(noRun);
    const run = () => checkWorkflowCi(path, assignment, candidate, true);
    await expect(run()).resolves.toMatchObject({ status: 'no-run' });
    expect(ciReads.mock.calls.some(([, input]) => input.sha === git.source)).toBe(true);
    ciReads.mockClear();
    await updateManagement(config, key, database => {
      database.prepare('UPDATE workflow_candidate SET previous_head = NULL WHERE run = ?').run(assignment.run);
    });
    await expect(run()).resolves.toMatchObject({ status: 'no-run' });
    expect(ciReads.mock.calls.every(([, input]) => input.sha === git.head)).toBe(true);
    expect(dispatchRun).toHaveBeenCalledTimes(2);
  });
});
