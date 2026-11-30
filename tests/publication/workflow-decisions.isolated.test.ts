import * as fs from 'node:fs';
import * as processes from 'node:child_process';
import { join } from 'node:path';
import { activateRuntime } from '../../src/runtime/harness-runtime.js';
import { requireWorkflowWriter, workflowLaunchPin } from '../../src/task/writer-release.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { createHash } from 'node:crypto';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { runCli } from '../../src/cli/cli.js';
import * as locks from '../../src/platform/node-lock.js';
import * as launcher from '../../src/runtime/start-management.js';
import { writeFileSync } from 'node:fs';
import type { FactoryConfig } from '../../src/config/config.js';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/workflow-ci.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import * as publication from '../../src/cli/verb-publication.js';
import * as github from '../../src/pr/pr-observation.js';
import * as management from '../../src/runtime/management-state.js';
import { acceptanceRetryReady, acceptanceRetryRoute, checkWorkflowDeliveryAdmission, decisionRoute, publishAcceptanceRetry, publishWorkflowDecision } from '../../src/publication/workflow-decisions.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate } from '../../src/runtime/management-state.js';
import { selectFixtureDecisionRoles } from '../fixtures/onboarding/workflow-decisions.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('node:fs', { spy: true });
vi.mock('node:child_process', { spy: true });

const head = 'a'.repeat(40);
const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
const environment = 'fixture';
const created_at = '2026-03-01T00:00:00Z';
const comment = 'https://github.com/team/target/pull/17#issuecomment-';

function configureDecisions(config: FactoryConfig, path: string) {
  const contract = selectFixtureDecisionRoles(config, { issue: 878, environment, project: 't3-project', scopeLabel: 'Approved scope' });
  writeFileSync(path, stringify(config));
  return contract;
}

it('publishes current-head decisions from independent T3 threads and requires a positive review before acceptance', async () => {
  await withStartupFixture(async ({ config, path }) => {
    expect(() => decisionRoute(path, 'review')).toThrow('requires one configured agent for review');
    const { contract, assignment, candidate, worker, currentScope, checkCi, verify, read, publish, verifiedCi } = await setupRetry(config, path);
    expect(decisionRoute(path, 'acceptance')).toMatchObject({ role: 'acceptor', positive: 'accept' });
    const accept = (threadId: string) => publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId, environment });
    await expect(accept('acceptor')).rejects.toThrow('published positive review');
    verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Review passed.' });
    const review = (threadId: string) => publishWorkflowDecision(path, assignment, candidate, 'review', { threadId, environment });
    await expect(publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer', environment: 'foreign' })).rejects.toThrow('another environment');
    verify.mockResolvedValueOnce({ head: 'b'.repeat(40), ...revision, verdict: 'approve', notes: 'Different candidate.' });
    await expect(review('reviewer')).rejects.toThrow('does not identify the candidate head');
    currentScope.mockResolvedValueOnce({ ...assignment, requirements: 'changed scope' });
    await expect(review('reviewer')).rejects.toThrow('Approved requirements changed');
    await expect(review(worker.threadId)).rejects.toThrow('independent threads');
    expect(publish).not.toHaveBeenCalled();
    await expect(publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' }, 1))
      .resolves.toEqual({ approved: true, publication: comment + 1 });
    expect(verify).toHaveBeenLastCalledWith(assignment.run, 'decision-review-1', { threadId: 'reviewer', environment }, 'briefing-review-1');
    verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Different evidence.' });
    await expect(review('reviewer')).rejects.toThrow('different decision is already recorded');
    verify.mockResolvedValue({ head, ...revision, verdict: 'accept', notes: '## Checked\nAll criteria passed.' });
    await expect(accept('reviewer')).rejects.toThrow('independent threads');
    await expect(accept('acceptor')).resolves.toEqual({ approved: true, publication: comment + 2 });
    expect(publish).toHaveBeenCalledTimes(2);
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).resolves.toMatchObject({
      review: comment + 1, acceptance: comment + 2, ci: { status: 'success', ...revision },
    });
    checkCi.mockResolvedValueOnce({ ...verifiedCi, base: null });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('exact base and tested SHAs');
    const newCi = { ...verifiedCi, base: 'd'.repeat(40), tested: 'e'.repeat(40) };
    verify.mockResolvedValueOnce({ head, ...revision, verdict: 'approve', notes: 'Review passed.' });
    checkCi.mockResolvedValueOnce(newCi);
    await expect(review('reviewer')).rejects.toThrow('current exact CI revision');
    checkCi.mockResolvedValueOnce(newCi);
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('published positive review decision for the exact CI revision');
    checkCi.mockResolvedValueOnce(verifiedCi).mockResolvedValueOnce(newCi);
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('current exact CI revision');
    expect(publish).toHaveBeenCalledTimes(2);
    checkCi.mockResolvedValueOnce({ ...verifiedCi, status: 'stale', reason: 'pr_identity_changed' });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('pr_identity_changed');
    read.mockReturnValueOnce({ html_url: comment + 1, created_at, body: 'Edited', user: { login: contract.bodyWriter } });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('no longer matches');
    const approval = vi.spyOn(management, 'requireWorkflowApproval').mockResolvedValueOnce({ publication: 'https://github.com/team/target/pull/18#issuecomment-1', notes: 'Review passed.', retry: false });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).rejects.toThrow('does not belong to the candidate PR');
    approval.mockRestore();
  });
});

function mockDecisions() {
  const currentScope = vi.spyOn(admission, 'assignWorkflowTask');
  const verifiedCi = { status: 'success' as const, reason: 'verified', ...revision, run: 'run', wait: false, waitMs: 1000, waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42 };
  const checkCi = vi.spyOn(ci, 'checkWorkflowCi').mockResolvedValue(verifiedCi);
  vi.spyOn(github, 'verifyBodyWriter').mockImplementation(() => {});
  const verify = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ head, ...revision, verdict: 'accept', notes: '## Checked\nAll criteria passed.' });
  const notes = new Map<string, { html_url: string; created_at: string; body: string; user: { login: string } }>();
  const read = vi.spyOn(github, 'github').mockImplementation(endpoint => notes.get(endpoint));
  const publish = vi.spyOn(publication, 'publishReviewComment').mockImplementation((settings, _pr, sha, verdict, text, request, marker = 'Review') => {
    const acceptanceId = verdict === 'reject' ? 3 : 2;
    const reviewId = notes.has(`repos/${settings.repository}/issues/comments/1`) ? 4 : 1;
    const id = marker === 'Review' ? reviewId : acceptanceId;
    const url = comment + id;
    notes.set(`repos/${settings.repository}/issues/comments/${id}`, {
      html_url: url, created_at, body: publication.decisionCommentBody(sha, verdict, text, request, marker), user: { login: settings.bodyWriter },
    });
    return url;
  });
  return { currentScope, checkCi, verify, read, publish, verifiedCi };
}

it('starts one same-PR retry, preserves the refusal and admits only the new independent acceptance', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const output = vi.fn<(value: string) => void>();
    const args = ['start', '--mode', 'retry-acceptance', '--issue', '878', '--pr', '17', '--sha', head, '--config', path];
    await expect(runCli(args, output)).rejects.toThrow('requires a configured T3 installation');
    const { assignment, candidate, verify, checkCi, verifiedCi, publish } = await setupRetry(config, path);
    verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Original independent review' });
    await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' });
    verify.mockResolvedValue({ head, ...revision, verdict: 'reject', notes: '## Checked\nLocal verification did not complete.' });
    await expect(publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId: 'rejecting-acceptor' }))
      .resolves.toEqual({ approved: false, publication: comment + 3 });

    const original = vi.spyOn(receipts, 'verifyRejectedAcceptance').mockResolvedValue(undefined);
    const retryAgent = vi.spyOn(receipts, 'verifyAcceptanceRetryAgent')
      .mockResolvedValue({ head, ...revision, verdict: 'accept', notes: '## Checked\nThe independent repeat passed.' });
    await expect(acceptanceRetryRoute(path, assignment, candidate, revision, 'not-started')).rejects.toThrow('no confirmed launch receipt');
    checkCi.mockResolvedValueOnce({ ...verifiedCi, status: 'stale', reason: 'merge_result_base_stale' });
    await expect(acceptanceRetryReady(path, assignment, candidate)).rejects.toThrow('merge_result_base_stale');
    await expect(acceptanceRetryReady(path, assignment, { ...candidate, head: 'b'.repeat(40) })).rejects.toThrow('recorded workflow candidate');

    const run = { runId: 'retry-run', workflow: 'i247-retry-acceptance', status: 'running' };
    const execute = vi.fn<Awaited<ReturnType<typeof launcher.workflowExecutor>>>().mockReturnValue(JSON.stringify({ run }));
    vi.spyOn(launcher, 'workflowExecutor').mockResolvedValue(execute);
    await runCli([...args, '--format', 'json'], output);
    expect(JSON.parse(output.mock.lastCall![0])).toEqual(run);
    await runCli(args, output);
    expect(output.mock.lastCall![0]).toContain('run: retry-run');
    expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
    expect(execute.mock.calls[0][1]).toEqual([
      'workflow', 'start', '--key', expect.stringMatching(/^i247-acceptance-retry-[a-f0-9]{64}$/),
      '--json', '--input', expect.stringContaining(candidate.head), 'i247-retry-acceptance',
    ]);
    await expect(acceptanceRetryRoute(path, assignment, candidate, revision, 'another-native-run')).resolves.toBeNull();
    expect(publish).toHaveBeenCalledTimes(2);
    await expect(acceptanceRetryRoute(path, assignment, candidate, revision, run.runId)).resolves.toMatchObject({ role: 'acceptor', rejection: comment + 3 });

    await expect(publishAcceptanceRetry(path, assignment, candidate, revision, { threadId: 'rejecting-acceptor' })).rejects.toThrow('independent threads');
    const acquire = locks.acquireLock;
    const lock = vi.spyOn(locks, 'acquireLock').mockImplementationOnce(path => {
      checkCi.mockResolvedValueOnce({ ...verifiedCi, status: 'stale', reason: 'merge_result_base_stale' });
      return acquire(path);
    });
    await expect(publishAcceptanceRetry(path, assignment, candidate, revision, { threadId: 'another-acceptor' }))
      .rejects.toThrow('merge_result_base_stale');
    expect(lock).toHaveBeenCalled();
    lock.mockRestore();
    expect(publish).toHaveBeenCalledTimes(2);
    await expect(publishAcceptanceRetry(path, assignment, candidate, revision, { threadId: 'another-acceptor' }))
      .resolves.toEqual({ approved: true, publication: comment + 2 });
    expect(retryAgent).toHaveBeenLastCalledWith(run.runId, { threadId: 'another-acceptor', environment });
    expect(original).toHaveBeenLastCalledWith(assignment.run, comment + 3);
    expect(publish).toHaveBeenCalledTimes(3);
    await expect(management.requireWorkflowAcceptanceRefusal(config, managementKey(path), assignment, candidate, 'reject'))
      .resolves.toMatchObject({ publication: comment + 3, revision });
    await expect(checkWorkflowDeliveryAdmission(path, assignment, candidate)).resolves.toMatchObject({
      review: comment + 1, acceptance: comment + 2, ci: { status: 'success', ...revision },
    });
    await expect(runCli(['start', '--mode', 'retry-acceptance', '--issue', '878', '--pr', '17', '--sha', head], output))
      .rejects.toThrow('Select the existing workflow installation');
  });
});

it('gives a new exact tuple its own retry while keeping the original receipt', async () => {
  await withRetryFixture(async ({ path, assignment, candidate, verify, checkCi, verifiedCi }) => {
    verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Original independent review.' });
    await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'first-reviewer' });
    verify.mockResolvedValue({ head, ...revision, verdict: 'reject', notes: '## Checked\nThe first evaluation failed.' });
    await publishWorkflowDecision(path, assignment, candidate, 'acceptance', { threadId: 'first-acceptor' });
    vi.spyOn(receipts, 'verifyRejectedAcceptance').mockResolvedValue(undefined);
    const execute = vi.fn<Awaited<ReturnType<typeof launcher.workflowExecutor>>>()
      .mockReturnValueOnce(JSON.stringify({ run: { runId: 'old-run', workflow: 'i247-retry-acceptance', status: 'running' } }))
      .mockReturnValue(JSON.stringify({ run: { runId: 'new-run', workflow: 'i247-retry-acceptance', status: 'running' } }));
    vi.spyOn(launcher, 'workflowExecutor').mockResolvedValue(execute);
    const output = vi.fn<(value: string) => void>();
    const args = ['start', '--mode', 'retry-acceptance', '--issue', '878', '--pr', '17', '--sha', head, '--config', path];
    await runCli(args, output);
    const latest = { base: 'd'.repeat(40), tested: 'e'.repeat(40) };
    checkCi.mockResolvedValue({ ...verifiedCi, ...latest });
    await expect(acceptanceRetryRoute(path, assignment, candidate, revision, 'old-run')).rejects.toThrow('published positive review');
    await expect(runCli(args, output)).rejects.toThrow('published positive review');
    verify.mockResolvedValue({ head, ...latest, verdict: 'approve', notes: 'New base independently reviewed.' });
    await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'second-reviewer' });
    await runCli(args, output);
    await runCli(args, output);
    expect(execute.mock.calls[0][1]).not.toEqual(execute.mock.calls[1][1]);
    expect(execute.mock.calls[1]).toEqual(execute.mock.calls[2]);
    await expect(acceptanceRetryRoute(path, assignment, candidate, latest, 'old-run')).resolves.toBeNull();
    await expect(acceptanceRetryRoute(path, assignment, candidate, revision, 'old-run')).rejects.toThrow('current exact CI revision');
    await expect(acceptanceRetryRoute(path, assignment, candidate, latest, 'new-run')).resolves.toMatchObject(latest);
    const agent = vi.spyOn(receipts, 'verifyAcceptanceRetryAgent').mockResolvedValue({ head, ...revision, verdict: 'accept', notes: '## Checked\nAccepted old revision only.' });
    await expect(publishAcceptanceRetry(path, assignment, candidate, latest, { threadId: 'new-acceptor' })).rejects.toThrow('current exact CI revision');
    expect(agent).toHaveBeenLastCalledWith('new-run', { threadId: 'new-acceptor', environment });
  });
});

it('verifies a migrated head-only acceptance refusal as history while requiring current review', async () => {
  await withRetryFixture(async ({ config, path, contract, assignment, candidate, verify, read }) => {
    verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'The current tuple was reviewed.' });
    await publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' });
    await expect(acceptanceRetryReady(path, assignment, candidate)).rejects.toThrow('published original acceptance refusal');
    const legacyNotes = '## Checked\nA prior acceptance refused.';
    const legacyUrl = comment + 3;
    const sqlite = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      sqlite.prepare(`INSERT INTO workflow_revision_decision (run, purpose, head, base, tested, thread, environment, verdict, notes, publication)
        VALUES (?, 'acceptance', ?, '', '', 'prior-acceptor', ?, 'reject', ?, ?)`)
        .run(assignment.run, head, environment, legacyNotes, legacyUrl);
    } finally { sqlite.close(); }
    const request = createHash('sha256').update(JSON.stringify([assignment.run, 'acceptance', head])).digest('hex');
    const oldComment = publication.decisionCommentBody(head, 'reject', legacyNotes, request, 'Acceptance');
    const observe = read.getMockImplementation()!;
    read.mockImplementation((endpoint, ...input) => endpoint.endsWith('/comments/3')
      ? { html_url: legacyUrl, body: oldComment, user: { login: contract.bodyWriter }, created_at: '2026-03-01T00:00:00Z' } : observe(endpoint, ...input));
    vi.spyOn(receipts, 'verifyRejectedAcceptance').mockResolvedValue(undefined);
    await expect(acceptanceRetryReady(path, assignment, candidate)).resolves.toMatchObject({ rejection: legacyUrl, ...revision });
  });
});

type RetryFixture = Awaited<ReturnType<typeof setupRetry>> & { config: FactoryConfig; path: string };

async function withRetryFixture(action: (fixture: RetryFixture) => Promise<void>) {
  await withStartupFixture(async ({ config, path }) => {
    await action({ config, path, ...await setupRetry(config, path) });
  });
}

async function setupRetry(config: FactoryConfig, path: string, pin?: ReturnType<typeof workflowLaunchPin>) {
  const contract = configureDecisions(config, path);
  if (pin) {
    contract.testFixture = false;
    writeFileSync(path, stringify(config));
  }
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }), pin);
  const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
  const worker = { threadId: 'worker', environment };
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository: contract.repository, pr: 17, head });
  const doubles = mockDecisions();
  doubles.currentScope.mockResolvedValue(assignment);
  return { contract, assignment, candidate, worker, ...doubles };
}

it('publishes and reconciles an exact review from a pinned release after two activations and rollback', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const runtime = temporaryDirectory('decision-runtime-');
    const release = process.cwd(), verifyMarker = join(release, '.verified-runtime.json');
    const current = join(runtime.path, 'current');
    const releaseState = await mockVerifiedDecisionRuntime(release, verifyMarker);
    const activate = (stage: Parameters<typeof activateRuntime>[1]) => activateRuntime(runtime.path, stage, () => {});
    try {
      vi.stubEnv('HARNESS_RUNTIME', runtime.path);
      expect(workflowLaunchPin()).toBeUndefined();
      fs.symlinkSync(release, current);
      const pin = workflowLaunchPin();
      expect(pin).toEqual({ source: release, sha: head });
      const { assignment, candidate, publish, verify, read } = await setupRetry(config, path, pin);
      const live = vi.spyOn(receipts, 'verifyActiveTaskRun').mockResolvedValue(undefined);
      verify.mockResolvedValue({ head, ...revision, verdict: 'approve', notes: 'Exact review.' });
      const review = () => publishWorkflowDecision(path, assignment, candidate, 'review', { threadId: 'reviewer' });
      const active = vi.spyOn(receipts, 'verifyActiveManagementRun').mockResolvedValue(undefined);
      await requireWorkflowWriter(config, path, assignment.run, 'i247-management');
      expect(active).toHaveBeenCalledWith(assignment.run, 'i247-management');
      activate(() => 'second release');
      activate(() => 'third release');
      expect(workflowLaunchPin()).toBeUndefined();
      await expect(requireWorkflowWriter(config, path, 'unknown-run', 'task')).rejects.toThrow('pinned to the confirmed run');
      for (const invalid of [{ marker: '{' }, { marker: '{"sha":"different"}' }, { dirty: ' M source.ts' }]) {
        const verified = { ...releaseState };
        Object.assign(releaseState, invalid);
        await expect(review()).rejects.toThrow('pinned to the confirmed run');
        Object.assign(releaseState, verified);
      }
      await expect(review()).resolves.toEqual({ approved: true, publication: comment + 1 });
      activate(null);
      await expect(review()).resolves.toEqual({ approved: true, publication: comment + 1 });
      expect(read).toHaveBeenCalledWith('repos/team/target/issues/comments/1');
      live.mockRejectedValueOnce(new Error('T3 did not confirm an active workflow run.'));
      await expect(review()).rejects.toThrow('did not confirm an active workflow run');
      await management.stopManagement(config, managementKey(path));
      await expect(review()).rejects.toThrow('STOP is active');
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      runtime.remove();
      vi.unstubAllEnvs();
    }
  });
});

async function mockVerifiedDecisionRuntime(release: string, path: string) {
  const state = { marker: JSON.stringify({ sha: head }), dirty: '' };
  const { existsSync, readFileSync: read } = await vi.importActual<typeof fs>('node:fs');
  const { spawnSync: spawn } = await vi.importActual<typeof processes>('node:child_process');
  vi.spyOn(fs, 'existsSync').mockImplementation(file => file === path || existsSync(file));
  vi.spyOn(fs, 'readFileSync').mockImplementation((file, options) => file === path ? state.marker : read(file, options));
  vi.spyOn(processes, 'spawnSync').mockImplementation((command, args, options) => {
    if (options?.cwd !== release) return spawn(command, args, options);
    const stdout = Array.isArray(args) && args[0] === 'rev-parse' ? head : state.dirty;
    return { status: command === 'git' ? 0 : 1, stdout } as ReturnType<typeof processes.spawnSync>;
  });
  return state;
}
