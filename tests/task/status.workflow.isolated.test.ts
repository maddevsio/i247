import { decisionsFor } from '../../src/config/decision-policy.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { selectPriorWorkflowSchema, selectWorkflowSchemaBeforeRuntimePins } from '../config/state/fixtures/prior-workflow-schema.js';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { requirementsText } from '../../src/cli/markdown-source.js';
import * as github from '../../src/pr/observation.js';
import * as scopes from '../../src/task/workflow-task-admission.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as ciBoundary from '../../src/ci/api.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import * as workflowCi from '../../src/ci/workflow-ci.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { publishWorkflowDecision } from '../../src/publication/workflow-decisions.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate, stopManagement, updateManagement } from '../../src/runtime/management-state.js';
import { bodyTime, canonicalState, canonicalText, githubFixture } from '../fixtures/github-fixture.js';
import { mergeCheckSteps, nativeCiEvidence } from '../fixtures/fixture.js';
import { selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

it('renders SQLite decisions without issue metadata and clears them for a moved GitHub head', async () => {
  await withStartupFixture(async fixture => {
    const context = configure(fixture);
    const receipts = await assign(context);
    const { agent } = await decide(context, receipts);
    await checkComments(context);
    await checkCandidate(context, receipts);
    await checkCorrections(context, receipts, agent);
    selectWorkflowSchemaBeforeRuntimePins(workflowDatabasePath(context.config));
    await expect(context.readStatus()).resolves.toMatchObject({ decisions: [{ decision: { verdict: 'failed' } }, { decision: null }] });
  });
});

it('reads the retained assignment from prior SQLite before activation without changing the schema', async () => {
  await withStartupFixture(async fixture => {
    const context = configure(fixture);
    const { assignment, candidate } = await assign(context);
    const sqlite = workflowDatabasePath(fixture.config);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(sqlite);
    try {
      selectPriorWorkflowSchema(database, 1);
      const status = await context.readStatus();
      expect(status).toMatchObject({ workflowAssignment: assignment, candidate: candidate.head,
        decisions: [{ decision: null }, { decision: null }] });
      expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'workflow_schema'").get()).toBeUndefined();
      expect(database.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
    } finally { database.close(); }
  });
});

it('reads the completed exact delivery receipt in task-status without an issue-body receipt', async () => {
  await withStartupFixture(async fixture => {
    const context = configure(fixture);
    const { key, assignment, candidate } = await assign(context);
    const { config, native, readStatus } = context;
    native.issues.get(8)!.state = 'closed';
    native.pull.state = 'closed';
    native.pull.merged = true;
    await updateManagement(config, key, db => db.prepare(`
      INSERT INTO workflow_delivery (run, repository, pr, head, base_ref, base, tested, completed)
      VALUES (?, ?, ?, ?, 'main', ?, ?, 0)
    `).run(assignment.run, candidate.repository, candidate.pr, candidate.head, revision.base, revision.tested));
    expect(await readStatus()).toMatchObject({ phase: 'Delivered (record pending)' });
    await updateManagement(config, key, db => db.exec('UPDATE workflow_delivery SET completed = 1'));
    expect(await readStatus()).toMatchObject({ phase: 'Delivered — merge and closure recorded' });
    native.pull.head.sha = 'f'.repeat(40);
    expect(await readStatus()).toMatchObject({ phase: 'Delivered (record pending)' });
  });
});

it('withholds decisions if actual exact CI observes a new base for the displayed head', async () => {
  await withStartupFixture(async fixture => {
    const context = configure(fixture);
    const assigned = await assign(context);
    const { candidate } = assigned;
    await decide(context, assigned);
    const { native, config, path, contract, readStatus } = context;
    config.delivery.freshness = 'merge-result';
    contract.delivery = { freshness: 'merge-result' };
    contract.ciSource = { repository: contract.repository, workflow: 'check.yml', requiredJobs: ['check'] };
    writeFileSync(path, stringify(config));
    native.pull.base.sha = revision.base;
    const calls = useLiveMergeCi(context, candidate.head);
    await expect(readStatus()).resolves.toMatchObject({ ci: { status: 'success' }, decisions: [{ decision: { verdict: 'passed' } }, { decision: { verdict: 'failed' } }] });
    native.pull.base.sha = 'd'.repeat(40);
    await expect(readStatus()).resolves.toMatchObject({ pull: { base: { sha: native.pull.base.sha } }, ci: { status: 'stale', reason: 'pr_identity_changed' },
      decisions: [{ decision: null, recheck: 'The PR and CI observations differ. Recheck the current candidate.' }, { decision: null }] });
    expect(calls).toHaveBeenCalledWith(`repos/${contract.repository}/pulls/17`);
  });
});

it('shows an unassigned installation and preserves the status of unsupported decision purposes', async () => {
  await withStartupFixture(async fixture => {
    const context = configure(fixture);
    const { config, path, native, contract, readStatus } = context;
    await recordManagementRun(config, managementKey(path), () => ({ runId: 'management', workflow: 'i247-management', status: 'running' }));
    expect(await readStatus()).toMatchObject({ source: 'workflow-sqlite', workflowAssignment: null, owner: 'Unassigned' });
    const assigned = await assign(context);
    await decide(context, assigned);
    delete config.roles.implementer.alias;
    const { review } = decisionsFor(contract);
    contract.decisions = { audit: { ...review, criterion: 'REVIEW', kind: 'human' } };
    writeFileSync(path, stringify(config));
    expect(await readStatus()).toMatchObject({ owner: 'implementer', decisions: [
      { purpose: 'audit', decision: null }, { purpose: 'acceptance', decision: null },
    ] });
    Object.assign(native.issues.get(8)!, { body: null });
    await expect(readStatus()).rejects.toThrow('Issue lacks canonical requirements');
  });
});

const observeNativeCi = ciSnapshot;

function useLiveMergeCi({ native }: Context, head: string) {
  native.ciSpy.mockImplementation(observeNativeCi);
  const source = nativeCiEvidence();
  const run = { ...source.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', revision.tested, head, revision.base, false) };
  const jobs = source.jobs.map(job => ({ ...job, steps: mergeCheckSteps() }));
  return vi.spyOn(ciBoundary, 'ciApi').mockImplementation(endpoint => {
    if (endpoint.includes('/contents/.github/workflows/')) return { content: readFileSync('.github/workflows/check.yml').toString('base64') };
    if (endpoint.includes('/git/matching-refs/')) return [];
    if (endpoint.endsWith('/pulls/17')) return { state: 'open', mergeable: true, head: { sha: head }, base: { sha: revision.base, ref: 'main' }, merge_commit_sha: revision.tested };
    if (endpoint.endsWith('/branches/main')) return { commit: { sha: revision.base } };
    if (endpoint.endsWith(`/commits/${revision.tested}`)) return { sha: revision.tested, parents: [{ sha: revision.base }, { sha: head }] };
    if (endpoint.includes('/runs?')) return { total_count: 1, workflow_runs: [run] };
    if (endpoint.endsWith('/runs/42')) return run;
    if (endpoint.endsWith('/attempts/1/jobs?per_page=100')) return { total_count: jobs.length, jobs };
    throw new Error(`Unexpected native CI endpoint ${endpoint}`);
  });
}

const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };

type Startup = Parameters<Parameters<typeof withStartupFixture>[0]>[0];
function configure({ config, path }: Startup) {
  const native = githubFixture('test-spy');
  native.ciSpy.mockImplementation((_options, request) => ({
    ...nativeCiEvidence(), candidate_sha: request.sha!, base_sha: revision.base, tested_sha: revision.tested,
  }));
  const environment = 'target-environment';
  const contract = selectFixtureDecisionRoles(config, { issue: 8, environment, project: 'target-workflow', scopeLabel: 'approved' });
  contract.repository = native.config.githubReadiness!.repository;
  contract.bodyWriter = native.config.githubReadiness!.bodyWriter;
  config.roles.implementer = { ...config.roles.dispatcher, alias: 'builder', permissions: ['work.submit'] };
  config.topology.actors = { ...config.topology.actors, implementer: { placement: 'standalone' } };
  writeFileSync(path, stringify(config));
  native.issues.get(8)!.body = canonicalText;
  native.issues.get(11)!.body = replaceBodyState(canonicalText, canonicalState(11));
  Object.assign(native.pull.base, { repo: { full_name: contract.repository } });
  const readGithub = github.github;
  const commentState: { edited: boolean; unavailable?: Error } = { edited: false };
  vi.spyOn(github, 'github').mockImplementation((endpoint, body, full) => {
    const comment = endpoint.match(/\/issues\/comments\/(\d+)$/);
    if (!comment) return readGithub(endpoint, body, full);
    if (commentState.unavailable && comment[1] === '1') throw commentState.unavailable;
    const item = native.comments.get(17)?.[Number(comment[1]) - 1] as { body: string } | undefined;
    return { ...item, created_at: bodyTime, ...(commentState.edited && comment[1] === '1' ? { body: 'Edited review' } : {}) };
  });
  const args = ['task-status', '--config', path, '--issue', '8'];
  const readStatus = async (selected = args) => {
    let json = '';
    await runCli([...selected, '--format', 'json'], value => { json = value; });
    return JSON.parse(json) as unknown;
  };
  return { config, path, native, contract, readStatus, commentState, args, environment };
}

type Context = ReturnType<typeof configure>;
async function assign({ config, path, native, contract, readStatus, environment }: Context) {
  const head = native.pull.head.sha;
  expect(await readStatus()).toMatchObject({ source: 'workflow-sqlite', workflowAssignment: null, owner: 'Unassigned' });
  expect(await readStatus(['task-status', '--config', path, '--issue', '11']))
    .toMatchObject({ source: 'managed-body', owner: 'worker', assignment: { active: true } });
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: 'management', workflow: 'i247-management', status: 'running' }));
  const requirements = createHash('sha256').update(requirementsText(canonicalText, contract.taskSections)).digest('hex');
  const assignment = await recordWorkflowAssignment(config, key, 8, () => requirements);
  expect(await readStatus()).toMatchObject({ workflowAssignment: assignment, threadId: null, requirementsCurrent: true });
  const worker = { threadId: 'worker', environment };
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository: contract.repository, pr: 17, head });
  expect(await readStatus()).toMatchObject({ candidate: head, decisions: [{ decision: null }, { decision: null }] });

  return { key, assignment, worker, candidate };
}

type Assignment = Awaited<ReturnType<typeof assign>>;
async function decide({ path, native, contract, readStatus }: Context, { assignment, candidate, worker }: Assignment) {
  const head = candidate.head;
  vi.spyOn(scopes, 'assignWorkflowTask').mockResolvedValue(assignment);
  vi.spyOn(workflowCi, 'checkWorkflowCi').mockResolvedValue({ status: 'success', reason: 'verified', ...revision, run: 'run', wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 });
  const agent = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Exact candidate reviewed.' });
  const review = await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' });
  agent.mockResolvedValue({ head, ...revision, verdict: 'reject', notes: '## Checked\nThe independent acceptance refused this candidate.' });
  const acceptance = await publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId: 'acceptor' });
  const prReads = () => native.calls.filter(call => call.endpoint === `repos/${contract.repository}/pulls/17`).length;
  const beforeStatus = prReads();
  const status = await readStatus();
  expect(prReads() - beforeStatus).toBe(1);
  expect(status).toMatchObject({ owner: 'builder', threadId: worker.threadId, bodyVersion: 0, candidate: head, candidatePr: 17,
    workflowAssignment: assignment, ci: { status: 'success', candidate_sha: head }, decisions: [
      { purpose: 'review', decision: { verdict: 'passed', sha: head, evidence: [review.publication] } },
      { purpose: 'acceptance', decision: { verdict: 'failed', sha: head, evidence: [acceptance.publication] } },
    ],
  });
  return { agent };
}

async function checkComments({ args, readStatus, commentState }: Context) {
  let text = '';
  await runCli(args, value => { text = value; });
  expect(text).toContain('Exact candidate reviewed.');
  commentState.edited = true;
  expect(await readStatus()).toMatchObject({ decisions: [{ decision: null, recheck: expect.stringContaining('no longer matches') as unknown }, { decision: { verdict: 'failed' } }] });
  commentState.edited = false;
  commentState.unavailable = Object.assign(new Error('Comment missing'), { stderr: 'gh: Not Found (HTTP 404)' });
  expect(await readStatus()).toMatchObject({ owner: 'builder', ci: { status: 'success' }, decisions: [
    { decision: null, recheck: expect.stringContaining('comment is missing') as unknown }, { decision: { verdict: 'failed' } },
  ] });
  commentState.unavailable = Object.assign(new Error('GitHub transport failed'), { stderr: 'gh: Server Error (HTTP 503)' });
  await expect(readStatus()).rejects.toThrow('GitHub transport failed');
  commentState.unavailable = undefined;
}

async function checkCandidate({ config, native, contract, readStatus }: Context, { key, assignment, worker, candidate }: Assignment) {
  const head = candidate.head;
  const prReads = () => native.calls.filter(call => call.endpoint === `repos/${contract.repository}/pulls/17`).length;
  await recordWorkflowCandidate(config, key, assignment, worker, { ...candidate, repository: 'outside/other' });
  const beforeForeign = prReads();
  await expect(readStatus()).rejects.toThrow('belongs to another GitHub repository');
  expect(prReads()).toBe(beforeForeign);
  await recordWorkflowCandidate(config, key, assignment, worker, candidate);
  native.pull.number = 19;
  await expect(readStatus()).rejects.toThrow('recorded T3 candidate identity');
  native.pull.number = 17;
  native.pull.head.repo.full_name = 'outside/other';
  await expect(readStatus()).rejects.toThrow('recorded T3 candidate identity');
  native.pull.head.repo.full_name = contract.repository;
  native.ciSpy.mockReturnValueOnce({ ...nativeCiEvidence(), candidate_sha: head, base_sha: null });
  expect(await readStatus()).toMatchObject({ candidate: head, decisions: [{ decision: null }, { decision: null }] });
  native.ciSpy.mockReturnValueOnce({ ...nativeCiEvidence(), candidate_sha: head, base_sha: 'd'.repeat(40), tested_sha: 'e'.repeat(40) });
  expect(await readStatus()).toMatchObject({ candidate: head, decisions: [{ decision: null }, { decision: null }] });
  native.issues.get(8)!.body = canonicalText + '\nScope changed.\n';
  expect(await readStatus()).toMatchObject({
    requirementsCurrent: false, phase: expect.stringContaining('requirements changed') as unknown,
    decisions: [{ decision: null }, { decision: null }],
  });
  native.issues.get(8)!.body = canonicalText;
  native.pull.head.sha = 'b'.repeat(40);
  expect(await readStatus()).toMatchObject({
    candidate: head, candidatePr: 17, pull: { head: { sha: native.pull.head.sha } },
    decisions: [{ purpose: 'review', decision: null }, { purpose: 'acceptance', decision: null }],
  });
  expect(native.ciSpy).toHaveBeenLastCalledWith(expect.anything(), { sha: native.pull.head.sha, pr: '17' });
}

async function checkCorrections({ config, path, native, readStatus }: Context, { key, assignment, worker, candidate }: Assignment,
  agent: Awaited<ReturnType<typeof decide>>['agent']) {
  const corrected = await recordWorkflowCandidate(config, key, assignment, worker, { ...candidate, head: native.pull.head.sha });
  agent.mockResolvedValue({ head: corrected.head, ...revision, verdict: 'changes', notes: 'Correct the current candidate.' });
  await publishWorkflowDecision(path, assignment, corrected, 'review', { threadId: 'reviewer' });
  await stopManagement(config, key);
  expect(await readStatus()).toMatchObject({
    candidate: corrected.head, reason: 'The current-head review requested changes.',
    next: expect.stringContaining('assigned T3 task workflow') as unknown,
    decisions: [{ purpose: 'review', decision: { verdict: 'failed' } }, { purpose: 'acceptance', decision: null }],
  });
  expect(native.issues.get(8)!.body).toBe(canonicalText);
  expect(native.calls.some(call => call.patch)).toBe(false);
}
