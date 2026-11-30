import { DatabaseSync } from 'node:sqlite';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as merge from '../../src/ci/ci-merge-result.js';
import * as ci from '../../src/ci/ci.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as queue from '../../src/ci/queue-ci.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { checkWorkflowCi } from '../../src/ci/workflow-ci.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';

it('dispatches through the existing CI primitive only when needed for the recorded exact candidate', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const { contract, assignment, candidate } = await configureCandidate(config, path);

    const green = { ...nativeCiEvidence(), repository: contract.repository, workflow: 'check.yml', pr: '17',
      status: 'success' as const, base_sha: candidateSha, candidate_sha: candidateSha, tested_sha: candidateSha };
    const noRun = { ...green, run: null, status: 'no-run' as const };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(noRun);
    const dispatch = vi.spyOn(queue, 'dispatchCi').mockImplementation((_config, _project, _pr, _sha, _ref, snapshot, _lane, _onSent, verify) => {
      verify!(snapshot!);
      return snapshot!;
    });
    const pull = {
      number: 17, state: 'open', draft: false, body: 'Closes #878',
      head: { ref: 'i247/issue-878', sha: candidateSha, repo: { full_name: contract.repository } },
      base: { ref: 'main', sha: candidateSha, repo: { full_name: contract.repository } },
    };
    const observeBase = vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(candidateSha);
    const observePull = vi.spyOn(observation, 'github').mockReturnValue(pull);
    await expect(checkWorkflowCi(path, assignment, { ...candidate, head: 'b'.repeat(40) }, true)).rejects.toThrow('recorded workflow candidate');
    await expect(checkWorkflowCi(path, assignment, { ...candidate, repository: 'foreign/repo' }, true)).rejects.toThrow('No trusted CI workflow');
    expect(observe).not.toHaveBeenCalled();
    await expect(checkWorkflowCi(path, assignment, candidate, true)).resolves.toMatchObject({ status: 'no-run', wait: true, waitMs: 20, attempts: 5 });
    expect(dispatch).toHaveBeenCalledWith(expect.any(Object), config.id, 17, candidateSha, 'i247/issue-878', noRun, 'ordinary', undefined, expect.any(Function));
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
    observePull.mockImplementationOnce(() => {
      const database = new DatabaseSync(workflowDatabasePath(config));
      try { database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)'); }
      finally { database.close(); }
      return pull;
    });
    await expect(checkWorkflowCi(path, assignment, candidate, false)).rejects.toThrow('STOP is active');
    await expect(checkWorkflowCi(path, assignment, candidate, true)).rejects.toThrow('STOP is active');
  });
});

it('returns actionable failure evidence only for a terminal repository check on the current exact candidate', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const { contract, assignment, candidate } = await configureCandidate(config, path);
    const evidence = nativeCiEvidence();
    const result = { ...evidence, repository: contract.repository, pr: '17', identity: 'merge-result' as const,
      base_ref: 'main', base_sha: candidateSha, status: 'failure' as const, reason: 'unsuccessful_conclusion' };
    const failedJob = { ...evidence.jobs[0], conclusion: 'failure' };
    const job = (name: string, status = 'completed', conclusion = 'failure') => ({
      ...failedJob, steps: [{ name, status, conclusion }],
    });
    const observed = vi.spyOn(ci, 'ciSnapshot');
    vi.spyOn(merge, 'observeBaseBranch').mockReturnValue(candidateSha);
    const repo = { full_name: contract.repository };
    vi.spyOn(observation, 'github').mockReturnValue({
      number: 17, state: 'open', draft: false, body: 'Closes #878',
      head: { ref: 'i247/issue-878', sha: candidateSha, repo }, base: { ref: 'main', repo },
    });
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
