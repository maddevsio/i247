import { tested, mergedCommit, tree, prepareWorkflowDelivery, mutations, withDeliveryFixture, withDeliveryDatabase } from './fixtures/workflow-delivery.js';
import * as writer from '../../src/task/writer-release.js';
import * as artifacts from '../../src/publication/github-merge-result.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { parseDocument, stringify } from 'yaml';
import * as target from '../../src/ci/merge-result.js';
import * as githubObservation from '../../src/pr/observation.js';
import * as managementState from '../../src/runtime/management-state.js';
import * as checkWorker from '../../src/runtime/workflow-check-process.js';
import { attemptAcceptedWorkflowDelivery, deliverAssignedWorkflowTask, prepareProjectWorkflowMerge } from '../../src/delivery/workflow-delivery.js';
import { mergeResultRef } from '../../src/delivery/merge-result.js';
import { candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

it('requires the assigned T3 candidate and reuses the verified merge and close transport', async () => {
  await withDeliveryFixture(async ({ native, invoke, output }) => {
    await expect(invoke('879')).rejects.toThrow('selected T3 installation');
    await expect(invoke('878', '18')).rejects.toThrow('recorded T3 candidate');
    await expect(invoke('878', '17', 'implementer')).rejects.toThrow('Forbidden: github.update');
    native.state.draft = true;
    await expect(invoke()).rejects.toThrow('open, ready PR');
    native.state.draft = false;
    native.state.pullClosed = true;
    await expect(invoke()).rejects.toThrow('open, ready PR');
    native.state.pullClosed = false;
    expect(native.write).not.toHaveBeenCalled();
    await invoke();
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ merged: true, closed: true, verification: { status: 'matched', expectedBase: base, testedMerge: tested } });
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
    await invoke('878', '17', 'dispatcher', 'text');
    expect(output.mock.lastCall![0]).toContain('Report the verified merge and issue closure');
    native.state.merged = false;
    await expect(invoke()).rejects.toThrow('completed receipt');
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
  });
});

it.each([
  ['base movement', 'SELECT 1', tree, 'exact GitHub delivery tuple changed'],
  ['STOP', 'INSERT INTO management_stop (id, stopped) VALUES (1, 1)', base, 'STOP is active'],
  ['candidate movement', `UPDATE workflow_candidate SET head = '${mergedCommit}'`, base, 'assignment or candidate changed'],
])('blocks after planning when the final observation sees %s', async (_reason, sql, observedBase, error) => {
  await withDeliveryDatabase(async ({ native, invoke, observeTuple }, database) => {
    observeTuple.mockImplementationOnce(() => {
      database.exec(sql);
      return { pr: 17, head, ref: 'main', base: observedBase, merge: tested };
    });
    await expect(invoke()).rejects.toThrow(error);
    expect(native.write).not.toHaveBeenCalled();
  });
});

it('observes a lost merge response before retrying and closes the issue once', async () => {
  await withDeliveryDatabase(async ({ native, invoke, output, verified, path, assignment, candidate }, database) => {
    native.state.loseReply = true;
    await expect(invoke()).rejects.toThrow('inspect task-status and PR merge state');
    expect(native.state.merged).toBe(true);
    expect(native.state.closed).toBe(false);
    database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    await expect(deliverAssignedWorkflowTask(path, actor, assignment, candidate)).rejects.toThrow('STOP is active');
    expect(mutations(native)).toEqual([['pr', 'merge']]);
    expect(native.state.closed).toBe(false);
    database.exec('DELETE FROM management_stop');
    await invoke();
    await invoke();
    expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ merged: true, closed: true, verification: { status: 'matched' } });
    expect(verified).toHaveBeenCalledOnce();
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
  });
});

it('refuses to complete delivery when the GitHub readback does not match the tested tree', async () => {
  await withDeliveryFixture(async ({ native, invoke }) => {
    native.state.actualTree = mergedCommit;
    await expect(invoke()).rejects.toThrow('merge-parent verification mismatch');
    expect(native.state.closed).toBe(false);
    await expect(invoke()).rejects.toThrow('merge-parent verification mismatch');
    expect(native.write).toHaveBeenCalledOnce();
  });
});

it('refuses a merge without an intent, a changed PR and an unpinned CI revision', async () => {
  await withDeliveryFixture(async ({ native, invoke, verified, path, assignment, candidate }) => {
    native.state.merged = true;
    await expect(invoke()).rejects.toThrow('without a retained T3 delivery receipt');
    native.state.merged = false;
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      const observed = read(endpoint);
      if (!endpoint.endsWith('/pulls/17')) return observed;
      const pull = observed as { head: { sha: string } };
      return { ...pull, head: { ...pull.head, sha: mergedCommit } };
    });
    await expect(invoke()).rejects.toThrow('differs from the recorded T3 delivery candidate');
    native.read.mockImplementation(read);
    const evidence = await verified.getMockImplementation()!(path, assignment, candidate);
    verified.mockResolvedValueOnce({ ...evidence, ci: { ...evidence.ci, base: null } });
    await expect(invoke()).rejects.toThrow('requires the exact base and tested commit');
    expect(mutations(native)).toHaveLength(0);
  });
});

it('requires a configured repository for an explicit T3 delivery', async () => {
  await withStartupFixture(async fixture => {
    const { invoke, native } = await prepareWorkflowDelivery(fixture);
    delete fixture.config.githubReadiness;
    writeFileSync(fixture.path, stringify(fixture.config));
    await expect(invoke()).rejects.toThrow('configured GitHub repository');
    expect(native.write).not.toHaveBeenCalled();
  });
});

it('refuses to mark delivery complete if the retained intent disappears during readback', async () => {
  await withDeliveryDatabase(async ({ invoke, native }, database) => {
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (endpoint.endsWith(`/commits/${mergedCommit}`)) database.exec('DELETE FROM workflow_delivery');
      return read(endpoint);
    });
    await expect(invoke()).rejects.toThrow('no matching retained SQLite receipt');
    await expect(invoke()).rejects.toThrow('without a retained T3 delivery receipt');
    expect(mutations(native).filter(([verb]) => verb === 'pr')).toEqual([['pr', 'merge']]);
  });
});

it.each([false, true])('checks the account before merge or recovery writes (merged: %s)', async merged => {
  await withDeliveryFixture(async ({ native, invoke }) => {
    if (merged) {
      native.state.loseReply = true;
      await expect(invoke()).rejects.toThrow('inspect task-status and PR merge state');
    }
    native.state.viewer = 'different-account';
    await expect(invoke()).rejects.toThrow('Authenticated account is not the configured sole body writer');
    expect(mutations(native)).toEqual(merged ? [['pr', 'merge']] : []);
  });
});

it('delivers only the admitted T3 result and reconciles a replay without duplicate mutations', async () => {
  await withDeliveryFixture(async ({ native, path, assignment, candidate }) => {
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    const deliver = (scope = assignment, revision = candidate) => deliverAssignedWorkflowTask(path, actor, scope, revision);
    await expect(deliver({ ...assignment, run: 'another-run' })).rejects.toThrow('changed before delivery');
    await expect(deliver({ ...assignment, requirements: 'superseded scope' })).rejects.toThrow('changed before delivery');
    await expect(deliver(assignment, { ...candidate, head: mergedCommit })).rejects.toThrow('changed before delivery');
    await expect(deliver(assignment, { ...candidate, repository: 'other/repo' })).rejects.toThrow('changed before delivery');
    expect(mutations(native)).toEqual([]);
    const historicalRef = mergeResultRef({ pr: 908, head, base });
    const read = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (endpoint.includes('/git/matching-refs/')) return [{ ref: historicalRef, object: { sha: tested } }];
      if (endpoint.endsWith('/pulls/908')) return { state: 'closed', head: { sha: head }, base: { ref: 'retired' } };
      if (endpoint.endsWith('/branches/retired')) throw new Error('HTTP 404');
      return read(endpoint);
    });
    const delivered = { head, merged: true, closed: true };
    await expect(deliver()).resolves.toMatchObject(delivered);
    await expect(deliver()).resolves.toMatchObject(delivered);
    expect(native.write).toHaveBeenCalledTimes(2);
    expect(native.read).not.toHaveBeenCalledWith(`repos/${candidate.repository}/pulls/908`);
  });
});

it.each(['merge', 'close'])('revalidates the run before the %s mutation', async boundary => {
  await withDeliveryFixture(async ({ native, verified, path, assignment, candidate }) => {
    let retired = false;
    const admission = vi.spyOn(writer, 'requireWorkflowWriter').mockImplementation(async () => {
      if (retired) throw new Error('T3 did not confirm the selected active management workflow.');
    });
    onTestFinished(() => admission.mockRestore());
    if (boundary === 'merge') {
      const planned = verified.getMockImplementation()!;
      verified.mockImplementationOnce(async (...args) => {
        const result = await planned(...args);
        retired = true;
        return result;
      });
    } else {
      const write = native.write.getMockImplementation()!;
      native.write.mockImplementationOnce((...args) => {
        const result = write(...args);
        retired = true;
        return result;
      });
    }
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    await expect(deliverAssignedWorkflowTask(path, actor, assignment, candidate)).rejects.toThrow('selected active management workflow');
    expect(mutations(native)).toEqual(boundary === 'merge' ? [] : [['pr', 'merge']]);
  });
});

it('distinguishes changed exact evidence from transport failures and recovers the same accepted head', async () => {
  await withDeliveryFixture(async ({ native, path, assignment, candidate, observeTuple, verified }) => {
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    const latestBase = vi.spyOn(target, 'observeBaseBranch').mockReturnValue(base);
    const attempt = () => attemptAcceptedWorkflowDelivery(path, actor, { assignment, candidate }, { base, tested });
    observeTuple.mockImplementationOnce(() => { throw new Error('temporary GitHub outage'); });
    await expect(attempt()).resolves.toMatchObject({ status: 'blocked' });
    verified.mockRejectedValueOnce('transport unavailable');
    latestBase.mockImplementationOnce(() => { throw new Error('base lookup unavailable'); });
    await expect(attempt()).resolves.toEqual({ status: 'blocked', reason: 'transport unavailable' });
    latestBase.mockReturnValueOnce(tree);
    verified.mockRejectedValueOnce(new Error('exact CI is stale'));
    await expect(attempt()).resolves.toMatchObject({ status: 'stale' });
    verified.mockRejectedValueOnce(new Error('GitHub regenerated the merge commit'));
    observeTuple.mockReturnValueOnce({ head, base, merge: tree, ref: 'main', pr: 17 });
    await expect(attempt()).resolves.toMatchObject({ status: 'stale' });
    expect(native.write).not.toHaveBeenCalled();
    await expect(attempt()).resolves.toEqual({ status: 'delivered', reason: null });
    expect(native.write).toHaveBeenCalledTimes(2);
    expect(native.state).toMatchObject({ merged: true, closed: true });
  });
});

it('recovers a retained merge through closure and cleanup failures even after main advances', async () => {
  await withDeliveryDatabase(async ({ native, path, assignment, candidate, verified }, database) => {
    const actor = { role: 'dispatcher', sessionId: 'coordinator' };
    const attempt = () => attemptAcceptedWorkflowDelivery(path, actor, { assignment, candidate }, { base, tested });
    native.state.laggingPullState = true;
    native.state.closeUnavailable = true;
    const newerBase = vi.spyOn(target, 'observeBaseBranch').mockReturnValue(mergedCommit);
    await expect(attempt()).resolves.toEqual({ status: 'blocked', reason: 'issue closure unavailable' });
    expect(native.state).toMatchObject({ merged: true, closed: false });
    expect(database.prepare('SELECT base, tested, completed FROM workflow_delivery').get()).toEqual({ base, tested, completed: 0 });
    database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
    await expect(attempt()).rejects.toThrow('STOP is active');
    expect(native.write).toHaveBeenCalledTimes(2);
    database.exec('DELETE FROM management_stop');

    native.state.closeUnavailable = false;
    const cleanup = vi.spyOn(artifacts, 'cleanupGithubMerges').mockImplementationOnce(() => { throw new Error('cleanup unavailable'); });
    await expect(attempt()).resolves.toEqual({ status: 'blocked', reason: 'cleanup unavailable' });
    expect(native.state.closed).toBe(true);
    expect(database.prepare('SELECT completed FROM workflow_delivery').get()).toEqual({ completed: 1 });
    await expect(attempt()).resolves.toEqual({ status: 'delivered', reason: null });
    expect(newerBase).not.toHaveBeenCalled();
    expect(verified).toHaveBeenCalledOnce();
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(mutations(native).filter(([command]) => command === 'pr')).toEqual([['pr', 'merge']]);
    expect(native.write).toHaveBeenCalledTimes(3);
  });
});

it.each(['merge ref', 'head branch'] as const)('checks STOP after observing the %s and before deleting it', async target => {
  await withDeliveryDatabase(async ({ native, invoke }, database) => {
    const observe = native.read.getMockImplementation()!;
    native.read.mockImplementation(endpoint => {
      if (target === 'merge ref' && endpoint.includes('/git/matching-refs/')) {
        database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
        return [{ ref: mergeResultRef({ pr: 17, base, head }), object: { sha: tested } }];
      }
      if (target === 'head branch' && endpoint.endsWith('/branches/i247%2Fissue-878')) {
        database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)');
        return { protected: false, commit: { sha: head } };
      }
      return observe(endpoint);
    });
    await expect(invoke()).rejects.toThrow('STOP is active');
    expect(mutations(native)).toEqual([['pr', 'merge'], ['issue', 'close']]);
    expect(database.prepare('SELECT completed FROM workflow_delivery').get()).toEqual({ completed: 1 });
  });
});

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
