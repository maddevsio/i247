import { tree, prepareWorkflowDelivery, mutations } from './fixtures/workflow-delivery.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { parseDocument } from 'yaml';
import * as target from '../../src/ci/merge-result.js';
import * as githubObservation from '../../src/pr/observation.js';
import * as managementState from '../../src/runtime/management-state.js';
import * as checkWorker from '../../src/runtime/workflow-check-process.js';
import { deliverAssignedWorkflowTask, prepareProjectWorkflowMerge } from '../../src/delivery/workflow-delivery.js';
import { candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

it('authorizes the configured delivery role and reads back a project merge without repeating it', async () => {
  await withStartupFixture(async fixture => {
    const { native, path, assignment, candidate, verified } = await prepareWorkflowDelivery(fixture);
    const config = parseDocument(readFileSync(new URL('../../i247.bootstrap.yaml', import.meta.url), 'utf8'));
    config.set('id', fixture.config.id);
    config.set('state', fixture.config.state);
    config.set('context', {});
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
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (endpoint.endsWith(`/commits/${head}`)) return { sha: head, parents: [{ sha: base }], commit: { tree: { sha: tree } } };
      return read(endpoint);
    });
    await expect(prepareProjectWorkflowMerge(path, { role: 'coordinator', sessionId: 'assignment-owner' }, selected))
      .rejects.toThrow('Use the configured delivery stage owner');
    const lookup = vi.spyOn(managementState, 'readWorkflowTaskState');
    lookup.mockReturnValueOnce(null);
    await expect(prepareProjectWorkflowMerge(path, publisher, selected)).rejects.toThrow('No recorded delivery candidate');
    lookup.mockRestore();
    await expect(prepareProjectWorkflowMerge(path, publisher, { ...selected, candidate: { ...candidate, pr: 18 } }))
      .rejects.toThrow('changed before delivery');
    const subprocess = vi.spyOn(checkWorker, 'runWorkflowCheck').mockResolvedValueOnce(false);
    const signal = new AbortController().signal;
    await expect(prepareProjectWorkflowMerge(path, publisher, selected, signal)).resolves.toBe(false);
    expect(subprocess).toHaveBeenCalledWith(expect.any(URL), 'prepareProjectWorkflowMerge', [path, publisher, selected], signal);
    subprocess.mockRestore();
    await expect(prepareProjectWorkflowMerge(path, publisher, selected)).resolves.toBe(false);
    await expect(deliverAssignedWorkflowTask(path, publisher, assignment, candidate)).rejects.toThrow('through the project procedure');
    expect(mutations(native)).toEqual([]);

    native.state.merged = true;
    await expect(prepareProjectWorkflowMerge(path, publisher, selected)).resolves.toBe(true);
    await expect(deliverAssignedWorkflowTask(path, publisher, assignment, candidate)).resolves.toMatchObject({
      head, merged: true, closed: true, verification: { status: 'matched' },
    });
    await expect(deliverAssignedWorkflowTask(path, publisher, assignment, candidate)).resolves.toMatchObject({ merged: true, closed: true });
    expect(mutations(native)).toEqual([['issue', 'close']]);
  });
});
