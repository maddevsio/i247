import { tree, prepareWorkflowDelivery, mutations } from './fixtures/workflow-delivery.js';
import { writeFileSync } from 'node:fs';
import { loadConfig as pathConfig } from '../../src/config/file.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as target from '../../src/ci/merge-result.js';
import * as githubObservation from '../../src/pr/observation.js';
import * as managementState from '../../src/runtime/management-state.js';
import * as checkWorker from '../../src/runtime/workflow-check-process.js';
import { attemptAcceptedWorkflowDelivery, deliverAssignedWorkflowTask, prepareProjectWorkflowMerge } from '../../src/delivery/workflow-delivery.js';
import { assignedImplementationWorker } from '../../src/task/workflow-implementation.js';
import { candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

it('authorizes the configured delivery role and reads back a project merge without repeating it', async () => {
  await withStartupFixture(async fixture => {
    const { native, path, assignment, candidate, verified } = await prepareWorkflowDelivery(fixture, true);
    const config = declarativeStartupYaml(fixture.config);
    config.set('t3', fixture.config.t3);
    config.setIn(['delivery', 'freshness'], 'head-contains-base');
    config.setIn(['githubReadiness', 'repository'], candidate.repository);
    config.setIn(['githubReadiness', 'ciSource', 'repository'], candidate.repository);
    config.setIn(['githubReadiness', 'bodyWriter'], fixture.config.githubReadiness!.bodyWriter);
    config.setIn(['githubReadiness', 'testFixture'], true);
    config.setIn(['roles', 'publisher'], config.getIn(['roles', 'coordinator']));
    config.setIn(['workflow', 'stages', 'delivery', 'owner', 'roles'], ['publisher']);
    writeFileSync(path, String(config));

    const selected = { assignment, candidate };
    const publisher = { role: 'publisher', sessionId: 'delivery-owner' };
    vi.spyOn(target, 'observeBaseBranch').mockReturnValue(base);
    const ancestry = vi.spyOn(githubObservation, 'baseBehind').mockReturnValue(0);
    onTestFinished(() => ancestry.mockRestore());
    verified.mockImplementation(async (...args) => {
      expect(args[2]).toEqual(candidate);
      return { review: 'review', acceptance: 'acceptance', ci: {
        status: 'success', base, tested: head, reason: 'required checks passed', run: 'ci', wait: false, waitMs: 1000,
        waitMaxMs: 1000, timeoutMs: 1000, attempts: 1, rework: null, retryable: false, runId: 42,
      } };
    });
    let mergeable = true;
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (endpoint.endsWith(`/commits/${head}`)) return { sha: head, parents: [{ sha: base }], commit: { tree: { sha: tree } } };
      const result = read(endpoint);
      if (endpoint.endsWith('/pulls/17') && result && typeof result === 'object') return { ...result, mergeable: mergeable };
      return result;
    });
    await expect(prepareProjectWorkflowMerge(path, { role: 'coordinator', sessionId: 'assignment-owner' }, selected))
      .rejects.toThrow('Use the configured delivery stage owner');
    const lookup = vi.spyOn(managementState, 'readWorkflowTaskState');
    const current = managementState.readWorkflowTaskState(pathConfig(path), path, assignment.issue);
    lookup.mockReturnValueOnce(current).mockReturnValueOnce(null);
    await expect(prepareProjectWorkflowMerge(path, publisher, selected)).rejects.toThrow('No recorded delivery candidate');
    lookup.mockRestore();
    await expect(prepareProjectWorkflowMerge(path, publisher, { ...selected, candidate: { ...candidate, pr: 18 } }))
      .rejects.toThrow('changed before delivery');
    const subprocess = vi.spyOn(checkWorker, 'runWorkflowCheck').mockResolvedValueOnce('merge-required');
    const signal = new AbortController().signal;
    await expect(prepareProjectWorkflowMerge(path, publisher, selected, signal)).resolves.toBe('merge-required');
    expect(subprocess).toHaveBeenCalledWith(expect.any(URL), 'prepareProjectWorkflowMerge', [path, publisher, selected], signal);
    subprocess.mockRestore();
    await expect(prepareProjectWorkflowMerge(path, publisher, selected)).resolves.toBe('merge-required');
    await expect(deliverAssignedWorkflowTask(path, publisher, assignment, candidate)).rejects.toThrow('through the project procedure');
    expect(mutations(native)).toEqual([]);
    await checkCandidateCorrection(path, publisher, selected, value => { mergeable = value; });

    native.state.merged = true;
    await expect(prepareProjectWorkflowMerge(path, publisher, selected)).resolves.toBe('already-merged');
    await expect(deliverAssignedWorkflowTask(path, publisher, assignment, candidate)).resolves.toMatchObject({
      head, merged: true, closed: true, verification: { status: 'matched' },
    });
    await expect(deliverAssignedWorkflowTask(path, publisher, assignment, candidate)).resolves.toMatchObject({ merged: true, closed: true });
    checkReceiptProjection(path, assignment.issue, native);
  });
});

async function checkCandidateCorrection(path: string, actor: Parameters<typeof attemptAcceptedWorkflowDelivery>[1],
  selected: Parameters<typeof attemptAcceptedWorkflowDelivery>[2], setMergeable: (value: boolean) => void) {
  expect(assignedImplementationWorker(path, selected.assignment)).toEqual({ threadId: 'worker', environment: 'fixture' });
  expect(() => assignedImplementationWorker(path, { ...selected.assignment, requirements: 'stale' })).toThrow('current assigned worker');
  const attempt = () => attemptAcceptedWorkflowDelivery(path, actor, selected, { base, tested: head });
  await expect(attempt()).resolves.toEqual({
    status: 'blocked', reason: 'The configured delivery owner must merge the exact candidate through the project procedure before recording delivery.',
  });
  setMergeable(false);
  const result = await attempt();
  expect(result.status).toBe('correction');
  expect(result.reason).toContain('Resolve the confirmed PR conflicts');
  setMergeable(true);
}

function checkReceiptProjection(path: string, issue: number, native: Awaited<ReturnType<typeof prepareWorkflowDelivery>>['native']) {
  expect(mutations(native)).toEqual([['issue', 'close']]);
  expect(managementState.readWorkflowTaskState(pathConfig(path), path, issue)?.delivered).toBe(true);
}
