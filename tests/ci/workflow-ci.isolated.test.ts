import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi, type MockInstance } from 'vitest';
import * as merge from '../../src/ci/ci-merge-result.js';
import * as ci from '../../src/ci/ci.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as queue from '../../src/ci/queue-ci.js';
import { GithubRateLimit, GithubTransient } from '../../src/github/github-process.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { loadConfig } from '../../src/config/config-file.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { checkWorkflowCi } from '../../src/ci/workflow-ci.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate, stopManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';

it('dispatches through the existing CI primitive only when needed for the recorded exact candidate', async () => {
  await withCandidate(async ({ config, path, contract, key, assignment, candidate, pull, observePull }) => {
    const green = { ...nativeCiEvidence(), repository: contract.repository, workflow: 'check.yml', pr: '17',
      status: 'success' as const, base_sha: candidateSha, candidate_sha: candidateSha, tested_sha: candidateSha };
    const noRun = { ...green, run: null, status: 'no-run' as const };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(noRun);
    const dispatch = vi.spyOn(queue, 'dispatchCi').mockImplementation((_config, _project, _pr, _sha, _ref, snapshot, _lane, _onSent, verify, beforeWrite) => {
      verify!(snapshot!);
      beforeWrite!();
      return snapshot!;
    });
    const observeBase = vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(candidateSha);
    await expect(checkWorkflowCi(path, assignment, { ...candidate, head: 'b'.repeat(40) }, true)).rejects.toThrow('recorded workflow candidate');
    await expect(checkWorkflowCi(path, assignment, { ...candidate, repository: 'foreign/repo' }, true)).rejects.toThrow('No trusted CI workflow');
    expect(observe).not.toHaveBeenCalled();
    await expect(checkWorkflowCi(path, assignment, candidate, true)).resolves.toMatchObject({ status: 'no-run', wait: true, waitMs: 20, attempts: 5 });
    expect(dispatch).toHaveBeenCalledWith(expect.any(Object), config.id, 17, candidateSha, 'i247/issue-878', noRun, 'ordinary', undefined, expect.any(Function), expect.any(Function));
    await expect(checkWorkflowCi(path, assignment, candidate, false)).resolves.toMatchObject({ wait: true });
    expect(dispatch).toHaveBeenCalledOnce();

    observe.mockReturnValue({ ...green, candidate_sha: 'b'.repeat(40) });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('Successful CI does not identify');
    observe.mockReturnValue({ ...green, identity: 'merge-result', base_ref: 'main', base_sha: null });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('Successful CI does not identify');
    observe.mockReturnValue({ ...green, identity: 'merge-result', base_ref: 'retargeted' });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('Successful CI does not identify');
    observe.mockReturnValue({ ...green, identity: 'merge-result', base_ref: 'main' });
    observePull.mockReturnValueOnce({ ...pull, base: { ...pull.base, ref: 'retargeted' } });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('current GitHub candidate and assigned issue');
    observePull.mockReturnValueOnce({ ...pull, body: 'Closes #879' });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('current GitHub candidate and assigned issue');
    observeBase.mockReturnValueOnce('b'.repeat(40));
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('Successful CI does not identify');
    observePull.mockReturnValueOnce({ ...pull, base: { ...pull.base, sha: 'b'.repeat(40) } });
    await expect(checkWorkflowCi(path, assignment, candidate, true)).resolves.toMatchObject({ status: 'success', wait: false, tested: candidateSha });
    expect(observeBase).toHaveBeenLastCalledWith(`repos/${contract.repository}`, 'main');
    expect(dispatch).toHaveBeenCalledOnce();
    const mergeResult = { ...noRun, identity: 'merge-result' as const, base_ref: 'main' };
    observe.mockReturnValue({ ...mergeResult, base_ref: 'retargeted' });
    await expect(checkWorkflowCi(path, assignment, candidate, true)).rejects.toThrow('current assigned PR base');
    observe.mockReturnValue({ ...mergeResult, base_sha: 'b'.repeat(40) });
    await expect(checkWorkflowCi(path, assignment, candidate, true)).rejects.toThrow('current assigned PR base');
    observe.mockReturnValue(mergeResult);
    await expect(checkWorkflowCi(path, assignment, candidate, true)).resolves.toMatchObject({ wait: true });
    await verifyStopped(config, path, key, assignment, candidate);
  });
});

it('returns actionable failure evidence only for a terminal repository check on the current exact candidate', async () => {
  await withCandidate(async ({ path, assignment, candidate, evidence }) => {
    const result = { ...mergeEvidence(evidence), status: 'failure' as const, reason: 'unsuccessful_conclusion' };
    const failedJob = { ...evidence.jobs[0], conclusion: 'failure' };
    const job = (name: string, status = 'completed', conclusion = 'failure') => ({
      ...failedJob, steps: [{ name, status, conclusion }],
    });
    const observed = vi.spyOn(ci, 'ciSnapshot');
    vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(candidateSha);
    const exact = { ...result, jobs: [job('Run tests with full coverage')] };
    observed.mockReturnValue(exact);
    await expect(checkWorkflowCi(path, assignment, candidate, false)).resolves.toMatchObject({
      rework: 'Run tests with full coverage: https://github.com/run/42',
    });
    const packaging = 'Launcher and offline package smoke';
    observed.mockReturnValue({ ...exact, jobs: [job(packaging)] });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).resolves.toMatchObject({ rework: `${packaging}: https://github.com/run/42` });
    for (const unavailable of [
      { run: null }, { base_sha: null }, { tested_sha: null }, { candidate_sha: 'b'.repeat(40) },
      { repository: 'foreign/repo' }, { repository: null }, { pr: '18' }, { workflow: 'untrusted.yml' }, { base_ref: 'old-base' },
      { jobs: [failedJob] }, { jobs: [{ ...failedJob, name: 'optional' }] }, { jobs: evidence.jobs },
      { jobs: [job('Install locked dependencies')] }, { jobs: [job('Build CLI', 'in_progress')] },
      { jobs: [job('Build CLI', 'completed', 'success')] },
    ]) {
      observed.mockReturnValue({ ...exact, ...unavailable });
      await expect(checkWorkflowCi(path, assignment, candidate, false)).resolves.toMatchObject({ rework: null });
    }
  });
});

it('keeps the exact run on failed reads and reconciles one guarded retry for startup failure', async () => {
  await withCandidate(async ({ config, path, assignment, candidate, pull, observePull, evidence: green }) => {
    const failed = { ...green, status: 'failure' as const, reason: 'startup_failure' };
    const noRun = { ...green, status: 'no-run' as const, run: null };
    const retained = { runId: 42, tested: candidateSha, base: null };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(green);
    const dispatch = vi.spyOn(queue, 'dispatchCi').mockReturnValue(failed);
    const read = () => checkWorkflowCi(path, assignment, candidate, false, { retained });
    const retry = () => checkWorkflowCi(path, assignment, candidate, false, { retained, retryRun: 42 });

    observe.mockImplementationOnce(() => { throw new Error('observer implementation error'); });
    await expect(read()).rejects.toThrow('observer implementation error');
    observe.mockImplementationOnce(() => { throw new GithubRateLimit('private rate response'); });
    await expect(read()).resolves.toMatchObject({ status: 'unavailable', reason: 'github_rate_limited', wait: true });
    observePull.mockImplementationOnce(() => { throw new GithubTransient('private API response'); });
    await expect(read()).resolves.toMatchObject({ status: 'unavailable', reason: 'github_read_failed', wait: true });
    observePull.mockImplementationOnce(() => { throw Object.assign(new Error('private process stderr'), { status: 1 }); });
    await expect(read()).resolves.toMatchObject({ status: 'unavailable', reason: 'github_read_failed', wait: true });
    await expect(read()).resolves.toMatchObject({ status: 'success', runId: 42 });
    expect(observe).toHaveBeenLastCalledWith(expect.any(Object), expect.objectContaining({ run: '42' }));
    observe.mockReturnValueOnce({ ...green, tested_sha: 'b'.repeat(40) });
    await expect(read()).resolves.toMatchObject({ status: 'stale', reason: 'retained_ci_revision_changed' });
    observe.mockReturnValueOnce({ ...green, status: 'unavailable', reason: 'missing_required_jobs' });
    await expect(read()).resolves.toMatchObject({ status: 'unavailable', wait: false });
    await expect(retry()).resolves.toMatchObject({ status: 'success', runId: 42 });
    expect(dispatch).not.toHaveBeenCalled();

    observe.mockReturnValue(failed);
    await expect(read()).resolves.toMatchObject({ status: 'failure', retryable: true });
    observe.mockReturnValueOnce({ ...failed, workflow: 'wrong.yml' });
    await expect(retry()).rejects.toThrow('startup failure does not identify');
    const newer = { ...green, run: { ...green.run, id: 43 } };
    observe.mockReturnValueOnce(failed).mockReturnValueOnce(newer);
    await expect(retry()).resolves.toMatchObject({ status: 'success', runId: 43 });
    expect(observe).toHaveBeenLastCalledWith(expect.any(Object), expect.objectContaining({ run: '', afterRun: 42 }));
    observePull.mockReturnValueOnce(pull).mockImplementationOnce(() => { throw new GithubTransient('private read error'); });
    observe.mockReturnValueOnce(failed).mockReturnValueOnce(newer);
    await expect(retry()).resolves.toMatchObject({ status: 'unavailable', reason: 'github_read_failed', wait: true });
    observe.mockReturnValueOnce(failed).mockReturnValueOnce({ ...newer, status: 'unavailable', reason: 'incomplete_runs' });
    await expect(retry()).resolves.toMatchObject({ status: 'unavailable', reason: 'incomplete_runs', wait: true });
    expect(dispatch).not.toHaveBeenCalled();

    observe.mockReturnValueOnce(failed).mockReturnValueOnce(noRun);
    await expect(retry()).resolves.toMatchObject({ status: 'no-run', reason: 'retry_requested', runId: null, wait: true });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(expect.any(Object), config.id, 17, candidateSha,
      'i247/issue-878', failed, 'ordinary', undefined, expect.any(Function), expect.any(Function));
  });
});

it.each(['no-run', 'merge_result_base_stale'])('allows one ordinary dispatch after an unavailable observation becomes %s', async reason => {
  await withCandidate(async ({ path, assignment, candidate, evidence }) => {
    const green = mergeEvidence(evidence);
    const missing = { ...green, status: 'no-run' as const, reason: 'no_matching_run', run: null };
    const recovered = reason === 'no-run' ? missing : { ...missing, tested_sha: null, status: 'stale' as const, reason };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValueOnce({ ...missing, status: 'unavailable', reason: 'github_read_failed' })
      .mockReturnValueOnce(recovered).mockReturnValue(green);
    vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(candidateSha);
    const dispatch = vi.spyOn(queue, 'dispatchCi').mockImplementation((_config, _project, _pr, _sha, _ref, _state, _lane, _sent, guard) => {
      guard!(recovered);
      return missing;
    });
    const read = (allowDispatch: boolean) => checkWorkflowCi(path, assignment, candidate, allowDispatch);
    await expect(read(true)).resolves.toMatchObject({ status: 'unavailable', wait: true });
    expect(dispatch).not.toHaveBeenCalled();
    await expect(read(true)).resolves.toMatchObject({ status: 'no-run', wait: true });
    await expect(read(false)).resolves.toMatchObject({ status: 'success', tested: green.tested_sha, base: green.base_sha });
    expect(observe).toHaveBeenCalledTimes(3);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

it('refuses dispatch if STOP arrives during live base verification', async () => {
  await withCandidate(async ({ config, path, assignment, candidate, evidence }) => {
    const state = { ...mergeEvidence(evidence), status: 'no-run' as const, run: null };
    vi.spyOn(ci, 'ciSnapshot').mockReturnValue(state);
    vi.spyOn(merge, 'observeBaseBranch').mockImplementation(() => {
      const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
      try {
        database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
      } finally {
        database.close();
      }
      return candidateSha;
    });
    const writeRemote = vi.fn();
    vi.spyOn(queue, 'dispatchCi').mockImplementation((_config, _project, _pr, _sha, _ref, snapshot, _lane, _sent, guard) => {
      guard!(snapshot!);
      writeRemote();
      return snapshot!;
    });
    await expect(checkWorkflowCi(path, assignment, candidate, true)).rejects.toThrow('STOP is active');
    expect(writeRemote).not.toHaveBeenCalled();
  });
});

it('routes base movement to the worker even if the retained run just turned green', async () => {
  await withCandidate(async ({ path, assignment, candidate, evidence }) => {
    const green = mergeEvidence(evidence, 'b'.repeat(40));
    const newBase = 'c'.repeat(40);
    const retained = { runId: green.run.id, base: green.base_sha, tested: green.tested_sha };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(green);
    const live = vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(green.base_sha);
    const read = () => checkWorkflowCi(path, assignment, candidate, false, { retained });
    await expect(read()).resolves.toMatchObject({ status: 'success', base: green.base_sha });
    live.mockReturnValue(newBase);
    await expect(read()).resolves.toMatchObject({ status: 'stale', reason: 'retained_ci_base_changed', base: newBase });
    observe.mockReturnValue({ ...green, base_sha: newBase, status: 'stale', reason: 'run_identity_mismatch' });
    await expect(read()).resolves.toMatchObject({ status: 'stale', reason: 'retained_ci_base_changed', base: newBase, wait: false });
    observe.mockReturnValue({ ...green, status: 'stale', reason: 'pr_conflicts', base_sha: null, tested_sha: null, run: null });
    await expect(read()).resolves.toMatchObject({
      status: 'stale', reason: 'pr_conflicts', rework: 'Resolve the confirmed PR conflict against the current origin/main.', wait: false,
    });
  });
});

function mergeEvidence(evidence: ReturnType<typeof nativeCiEvidence>, base = candidateSha) {
  return { ...evidence, identity: 'merge-result' as const, base_sha: base, base_ref: 'main' };
}

it('binds head-based workflow CI to an observed base the tested head contains', async () => {
  await withCandidate(async ({ path, assignment, candidate, evidence }) => {
    const config = loadConfig(path);
    config.delivery.freshness = 'head-contains-base';
    writeFileSync(path, stringify(config));
    const base = 'b'.repeat(40);
    const observeBase = vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(base);
    const behind = vi.spyOn(observation, 'baseBehind').mockReturnValue(0);
    vi.spyOn(ci, 'ciSnapshot').mockReturnValue({ ...evidence, identity: 'head', base_sha: null, tested_sha: candidate.head });
    const result = () => checkWorkflowCi(path, assignment, candidate, false);
    await expect(result()).resolves.toMatchObject({ status: 'success', tested: candidate.head, base });
    expect(observeBase).toHaveBeenCalledWith(`repos/${candidate.repository}`, 'main');
    expect(behind).toHaveBeenCalledWith(candidate, { base: { sha: base }, head: { sha: candidate.head } }, true);
    behind.mockReturnValue(1);
    await expect(result()).resolves.toMatchObject({ status: 'stale', reason: 'head_behind_main' });
  });
});

type CandidateFixture = Awaited<ReturnType<typeof configureCandidate>> & {
  config: FactoryConfig; path: string; pull: ReturnType<typeof workflowPull>;
  observePull: MockInstance<typeof observation.github>;
  evidence: ReturnType<typeof nativeCiEvidence>;
};

async function withCandidate(run: (fixture: CandidateFixture) => Promise<void>) {
  await withStartupFixture(async ({ config, path }) => {
    const fixture = await configureCandidate(config, path);
    const repository = fixture.contract.repository;
    const pull = workflowPull(repository);
    const observePull = vi.spyOn(observation, 'github').mockReturnValue(pull);
    await run({ ...fixture, config, path, pull, observePull, evidence: { ...nativeCiEvidence(), repository, pr: '17' } });
  });
}

function workflowPull(repository: string) {
  const repo = { full_name: repository };
  return {
    number: 17, state: 'open', draft: false, body: 'Closes #878',
    head: { ref: 'i247/issue-878', sha: candidateSha, repo },
    base: { ref: 'main', sha: candidateSha, repo },
  };
}

async function configureCandidate(config: FactoryConfig, path: string) {
  const contract = config.githubReadiness!;
  contract.testFixture = true;
  contract.ciSource = { repository: contract.repository, workflow: 'check.yml', requiredJobs: ['check'] };
  config.t3 = { environmentId: 'fixture', management: {
    ref: 'i247-management', params: { project: 'fixture', issue: 878, taskBase: 'main' },
  } };
  config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
  writeFileSync(path, stringify({ ...config, ci: { ...config.ci, waitInitialMs: 20, waitMaxMs: 50, waitTimeoutMs: 90 }, topology: {
    ...config.topology, actors: { ...config.topology.actors, implementer: { placement: 'standalone' } },
  } }));
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
  const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
  const worker = { threadId: 'worker', environment: 'fixture' };
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository: contract.repository, pr: 17, head: candidateSha });
  return { contract, key, assignment, candidate };
}

async function verifyStopped(config: FactoryConfig, path: string, key: string, assignment: Parameters<typeof checkWorkflowCi>[1], candidate: Parameters<typeof checkWorkflowCi>[2]) {
  await stopManagement(config, key);
  await expect(checkWorkflowCi(path, assignment, candidate, true)).rejects.toThrow('STOP is active');
}

it('honors cancellation for both installed and recovery-aware workflow callers', async () => {
  await withCandidate(async ({ path, assignment, candidate }) => {
    const reason = new Error('workflow cancelled');
    const signal = AbortSignal.abort(reason);
    await expect(checkWorkflowCi(path, assignment, candidate, true, signal)).rejects.toBe(reason);
    await expect(checkWorkflowCi(path, assignment, candidate, true, { afterRun: 42 }, signal)).rejects.toBe(reason);
  });
});
