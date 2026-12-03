import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { join } from 'node:path';
import { setConfigSource } from '../../src/config/config-source.js';
import { expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { add, edit, expectDropReason, queueState, root, run, runDeadlineSequence, runWithTimers, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport, interceptBatchCi } from '../fixtures/delivery-batch-fixture.js';
import * as ci from '../../src/ci/ci.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { deliverySteps } from '../../src/delivery/delivery-step-log.js';

it('tests three ordered merges with one candidate CI and records run and position per PR', async () => {
  const transport = batchTransport();
  add(1); add(2); add(3);
  queueState.config.delivery = { ...queueState.config.delivery, freshness: 'merge-result' };
  await withQueueRoot(async () => {
    const result = await run();
    expect(result.entries).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'delivered' })]));
    expect(result.delivered, JSON.stringify(result)).toBe(3);
    expect(queueState.merged).toEqual([1, 2, 3]);
    expect(transport.runs).toHaveLength(1); expect(transport.refs.size).toBe(0);
    for (const number of [1, 2, 3]) {
      const issue = queueState.issues.get(number)!;
      expect(readBodyState(issue.body, issue.html_url)!.deliveryVerification!.batch).toMatchObject({ position: number, run: asymmetric.stringContaining('https:') });
    }
  });
});

it('skips a composing conflict and delivers the remaining members with one run', async () => {
  const transport = batchWithTwoTasks(); add(3); transport.failing.add(2);
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 2, skipped: 1 });
    expect(queueState.merged).toEqual([1, 3]); expect(transport.runs).toHaveLength(1);
  });
});

it.each(['failure', 'unavailable'] as const)('dissolves red CI and retains unavailable CI for recovery: %s', async status => {
  const transport = batchWithTwoTasks(); add(3);
  onGreenBatch(value => { value.status = status; });
  await withQueueRoot(async () => {
    expect((await runWithTimers(() => run())).delivered).toBe(status === 'failure' ? 3 : 0);
    expect(transport.runs).toHaveLength(1);
    expect(transport.refs.size).toBe(status === 'failure' ? 0 : 1);
  });
});

it.each(['head', 'closed', 'decision', 'base'])('rechecks every member after CI when another member changes %s', async change => {
  const transport = batchWithTwoTasks(); add(3);
  onGreenBatch(() => {
      if (change === 'head') queueState.pulls.get(3)!.head.sha = 'f'.repeat(40);
      if (change === 'closed') queueState.pulls.get(3)!.state = 'closed';
      if (change === 'decision') edit(3, state => { state.decisions[0].verdict = 'failed'; });
      if (change === 'base') queueState.liveBase = 'a'.repeat(40);
  });
  await withQueueRoot(async () => {
    const result = await run();
    expect(transport.runs).toHaveLength(1);
    if (change !== 'base') expect(queueState.merged).not.toContain(3);
    expect(result.entries).toHaveLength(3);
    for (const issue of queueState.issues.values()) expect(readBodyState(issue.body, issue.html_url)?.deliveryVerification?.batch).toBeUndefined();
  });
});

it.each(['decision', 'transport'])('leaves the next batch to CRD when %s changes after intent', async change => {
  const transport = batchWithTwoTasks();
  add(3);
  add(4);
  transport.hooks.afterCommand = args => {
    if (args?.[1] !== `${transport.root}/issues/1` || !args.includes('PATCH')) return;
    const issue = queueState.issues.get(1)!;
    if (!readBodyState(issue.body, issue.html_url)?.deliveryVerification?.batch) return;
    delete transport.hooks.afterCommand;
    if (change === 'decision') edit(2, state => { state.decisions[0].verdict = 'failed'; });
    else queueState.failure = `${root}/pulls/2`;
  };
  await withQueueRoot(async () => {
    const result = await runWithTimers(() => run());
    expect(transport.hooks.afterCommand).toBeUndefined();
    expect(result, JSON.stringify(result)).toMatchObject({ delivered: 1, skipped: 3 });
    const next = change === 'decision' ? 'choose a fresh deliver-queue run or an individual deliver' : 'Batch outcome uncertain';
    expect(result.entries.find(entry => entry.pr === 2)?.next).toContain(next);
    expect(queueState.merged).toEqual([4]);
    expect(transport.refs.size).toBe(1);
    const issue = queueState.issues.get(1)!;
    expect(readBodyState(issue.body, issue.html_url)?.deliveryVerification?.status).toBe('pending');
  });
});

it.each(['success', 'failure', 'changed'] as const)('keeps explicit issue scope when the batch CI is %s', mode => {
  const transport = batchWithTwoTasks();
  add(3);
  add(4);
  queueState.issues.get(4)!.state = 'closed';
  onGreenBatch(value => {
    if (mode === 'failure') value.status = 'failure';
    if (mode === 'changed') edit(2, state => { state.decisions[0].verdict = 'failed'; });
  });
  return withQueueRoot(async () => {
    const result = await runWithTimers(() => run(undefined, [1, 2, 4]));
    expect(result.entries.map(entry => entry.issue).sort()).toEqual([1, 2, 4]);
    expect(result.entries.find(entry => entry.issue === 4)?.next).toContain('No approved open candidate');
    expect(queueState.merged).toEqual(mode === 'success' ? [1, 2] : []);
    expect(transport.runs).toHaveLength(1);
  });
});

function batchWithTwoTasks() {
  const transport = batchTransport();
  add(1);
  add(2);
  return transport;
}

it('keeps max 1 on the existing serial path and bounds batches to the configured size', async () => {
  const transport = batchWithTwoTasks();
  queueState.config.delivery!.batch!.max = 1;
  await withQueueRoot(async () => {
    expect((await run()).delivered).toBe(2);
    expect(transport.runs).toHaveLength(0);
  });
});

it('skips an entirely conflicting batch without requesting CI', async () => {
  const transport = batchWithTwoTasks();
  transport.failing.add(1); transport.failing.add(2);
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 0, skipped: 2 });
    expect(transport.runs).toHaveLength(0);
  });
});

function onGreenBatch(action: (value: ReturnType<typeof ci.ciSnapshot>) => void) {
  interceptBatchCi((value, request) => {
    if (request.mode === 'head' && value.status === 'success') action(value);
    return value;
  });
}

it('uses serial delivery for the singleton tail after a full batch', async () => {
  const transport = batchTransport(); for (const number of [1, 2, 3, 4]) add(number);
  await withQueueRoot(async () => {
    expect((await run()).delivered).toBe(4);
    expect(queueState.merged).toEqual([1, 2, 3, 4]); expect(transport.runs).toHaveLength(1);
  });
});

it('propagates rate limits and reports uncertain preparation failures', async () => {
  const transport = batchWithTwoTasks();
  const { GithubRateLimit } = await import('../../src/github/github-process.js');
  transport.hooks.onCommit = () => { throw new GithubRateLimit('quota'); };
  await withQueueRoot(async () => {
    await expect(run()).rejects.toThrow('quota');
    transport.hooks.onCommit = () => { throw new Error('disk unavailable'); };
    expect(await run()).toMatchObject({ delivered: 0, skipped: 2, entries: [
      { next: asymmetric.stringContaining('uncertain') }, { next: asymmetric.stringContaining('uncertain') },
    ] });
  });
});

it.each([1, 2])('handles a base move after member %s without deleting an unpublished ref', async afterMember => {
  const transport = batchWithTwoTasks();
  let prepared = 0;
  transport.hooks.onCommit = () => { if (++prepared === afterMember) queueState.liveBase = 'a'.repeat(40); };
  await withQueueRoot(async () => {
    const result = await run();
    expect(result.entries).toHaveLength(2);
    expect(result).toMatchObject({ delivered: afterMember, skipped: 2 - afterMember });
    if (afterMember === 1) expect(result.entries.find(entry => entry.pr === 2)!.next).toContain('Batch base changed during preparation');
    expect(transport.refs.size).toBe(0); expect(transport.runs).toHaveLength(0);
  });
});

it.each(['late', 'race', 'bounded', 'none', 'full', 'conflict', 'invalid'] as const)('fixes queued batch membership at runner start: %s', async mode => {
  const transport = batchWithTwoTasks();
  add(3);
  if (mode !== 'full') edit(2, state => { state.decisions[0].verdict = 'failed'; });
  let waiting: string | undefined;
  let readback = false;
  interceptBatchCi((value, request) => {
    if (request.mode !== 'head' || value.status !== 'success') return value;
    if (!waiting) {
      waiting = request.sha;
      if (mode === 'conflict' || mode === 'invalid') transport.failing.add(2);
      if (mode === 'invalid') queueState.pulls.get(1)!.head.sha = 'f'.repeat(40);
      if (mode !== 'none') edit(2, state => { state.decisions[0].verdict = 'passed'; });
      return { ...value, status: 'pending', run: { ...value.run!, status: 'queued' } };
    }
    if (request.sha === waiting && mode === 'late' && !readback) {
      readback = true;
      return { ...value, status: 'pending', run: { ...value.run!, status: 'queued' } };
    }
    add(4);
    return value;
  });
  await withQueueRoot(async () => {
    const result = await run(mode === 'bounded' ? 1 : undefined);
    const members = {
      invalid: [], late: [1, 3, 2], full: [1, 2, 3], bounded: [1],
      race: [1, 3], none: [1, 3], conflict: [1, 3],
    };
    const expected = members[mode];
    expect(queueState.merged).toEqual(expected);
    expect(result.delivered).toBe(expected.length);
    const dispatchCount = mode === 'late' ? 2 : 1;
    expect(transport.runs).toHaveLength(mode === 'bounded' ? 0 : dispatchCount);
    expect(transport.refs.size).toBe(mode === 'invalid' ? 1 : 0);
  });
});

it('logs batch members, dispatch, green and per-member merges', async () => {
  batchTransport(); add(1); add(2);
  await withQueueRoot(async () => {
    expect((await run()).delivered).toBe(2);
    const steps = deliverySteps(queueState.config);
    expect(steps.find(step => step.step === 'batch-composed')).toMatchObject({ pr: 1, issue: 1, members: [1, 2], sha: asymmetric.any(String) });
    expect(steps.filter(step => step.step === 'candidate-dispatched')).toHaveLength(1);
    expect(steps.filter(step => step.step === 'candidate-green').map(step => step.pr)).toEqual([1, 2]);
    expect(steps.filter(step => step.step === 'merged').map(step => step.pr)).toEqual([1, 2]);
  });
});

it('keeps a jobless batch unresolved without replaying the original dispatch', async () => {
  const transport = batchWithTwoTasks();
  queueState.config.delivery.queue.ciWaitTimeoutMs = 50;
  queueState.config.delivery.queue.ciPollIntervalMs = 1;
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => {
    const value = observe(config, request);
    return request.mode === 'head' && value.status !== 'no-run' ? { ...value, status: 'pending', run: { ...value.run!, status: 'queued' }, jobs: [] } : value;
  });
  await withQueueRoot(async () => {
    const configPath = join(queueState.config.root, 'alternate config.yaml');
    setConfigSource(queueState.config, configPath);
    const result = await runWithTimers(() => run());
    expect(result).toMatchObject({ delivered: 0, skipped: 2 });
    expect(result.entries[0].next).toContain(`i247 ci-status --config '${configPath}'`);
    expect(transport.runs).toHaveLength(1);
    expect(fs.readdirSync(`${queueState.config.root}/.state/delivery-queue`).some(name => name.endsWith('.batch-dispatch'))).toBe(true);
    const steps = deliverySteps(queueState.config).map(step => step.step);
    expect(steps).toEqual(expect.arrayContaining(['batch-composed', 'candidate-dispatched', 'dropped']));
    expect(steps).not.toContain('candidate-red');
    expect(steps).not.toContain('retry');
    expectDropReason('original dispatch receipt');
  });
});

it('re-reads an unavailable batch observation without inventing a run identity', async () => {
  const transport = batchWithTwoTasks();
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => {
    const value = observe(config, request);
    return request.mode === 'head' && value.status !== 'no-run'
      ? { ...value, status: 'unavailable', reason: 'github_or_payload_unavailable', run: null, jobs: [] } : value;
  });
  await withQueueRoot(async () => {
    expect(await runWithTimers(() => run())).toMatchObject({ delivered: 0, skipped: 2 });
    expect(transport.runs).toHaveLength(1);
    const steps = deliverySteps(queueState.config).map(step => step.step);
    expect(steps).toContain('retry'); expect(steps).not.toContain('candidate-red');
  });
});

it.each([
  { batch: false, recoveryReadMs: 0 }, { batch: false, recoveryReadMs: 2000 },
  { batch: true, recoveryReadMs: 0 }, { batch: true, recoveryReadMs: 2000 },
])('rejects late recovery: batch=$batch, read=$recoveryReadMs ms', async ({ batch, recoveryReadMs }) => {
  const transport = batch ? batchTransport() : undefined;
  add(1); if (batch) add(2);
  await withQueueRoot(async () => {
    const observed = await runDeadlineSequence(batch, recoveryReadMs);
    expect(observed).toMatchObject({ delivered: 0, skipped: batch ? 2 : 1, elapsed: recoveryReadMs ? 13000 : 2000, waitCalls: 1 });
    expect(queueState.merged).toEqual([]);
    expect(observed.entries.every(entry => /unresolved|wait_timeout|timed out/i.test(entry.next))).toBe(true);
    expect(batch ? transport!.runs : queueState.dispatches).toHaveLength(batch ? 1 : 0);
    expect(observed.steps).toEqual(batch
      ? ['start', 'start', 'batch-composed', 'candidate-dispatched', 'retry', 'dropped', 'dropped']
      : ['start', 'retry', 'dropped']);
  });
});


it.each([false, true])('delivers both issue scopes of one PR without duplicate batch members: peer=%s', async peer => {
  const transport = batchWithTwoTasks(); if (peer) add(3);
  edit(2, state => {
    for (const decision of state.decisions) decision.pr = 1;
    for (const request of state.requests) request.publication!.pr = 1;
  });
  await withQueueRoot(async () => {
    const result = await run();
    expect(result.entries, JSON.stringify(result)).toEqual(expect.arrayContaining([
      expect.objectContaining({ issue: 1, pr: 1, status: 'delivered' }),
      expect.objectContaining({ issue: 2, pr: 1, status: 'delivered' }),
    ]));
    expect(result).toMatchObject({ delivered: peer ? 3 : 2, skipped: 0 });
    expect(queueState.merged).toEqual(peer ? [1, 3] : [1]);
    for (const issue of queueState.issues.values()) {
      expect(issue.state).toBe('closed');
      expect(readBodyState(issue.body, issue.html_url)!.deliveryVerification).toBeDefined();
    }
    expect(transport.runs).toHaveLength(peer ? 1 : 0);
  });
});
