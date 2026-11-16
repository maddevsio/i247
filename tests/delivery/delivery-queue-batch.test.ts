import { expect, it, vi } from 'vitest';
import { add, edit, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import * as ci from '../../src/ci/ci.js';
import { readBodyState } from '../../src/github/github-body.js';

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as api from '../../src/ci/ci-api.js';

it('tests three ordered merges with one candidate CI and records run and position per PR', async () => {
  const transport = batchTransport();
  add(1); add(2); add(3);
  delete queueState.config.projects.example.delivery;
  await withQueueRoot(async () => {
    const result = await run();
    expect(result.entries).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'delivered' })]));
    expect(result.delivered, JSON.stringify(result)).toBe(3);
    expect(queueState.merged).toEqual([1, 2, 3]);
    expect(transport.runs).toHaveLength(1); expect(transport.refs.size).toBe(0);
    for (const number of [1, 2, 3]) {
      const issue = queueState.issues.get(number)!;
      expect(readBodyState(issue.body, issue.html_url)!.deliveryVerification!.batch).toMatchObject({ position: number, run: expect.stringContaining('https:') });
    }
  });
});

it('skips a composing conflict and delivers the remaining members with one run', async () => {
  const transport = batchTransport(); add(1); add(2); add(3); transport.failing.add(2);
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 2, skipped: 1 });
    expect(queueState.merged).toEqual([1, 3]); expect(transport.runs).toHaveLength(1);
  });
});

it.each(['failure', 'unavailable'] as const)('dissolves red CI and retains unavailable CI for recovery: %s', async status => {
  const transport = batchTransport(); add(1); add(2); add(3);
  onGreenBatch(value => { value.status = status; });
  await withQueueRoot(async () => {
    expect((await run()).delivered).toBe(status === 'failure' ? 3 : 0);
    expect(transport.runs).toHaveLength(1);
    expect(transport.refs.size).toBe(status === 'failure' ? 0 : 1);
  });
});

it.each(['head', 'closed', 'decision', 'base'])('rechecks every member after CI when another member changes %s', async change => {
  const transport = batchTransport(); add(1); add(2); add(3);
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

it('keeps max 1 on the existing serial path and bounds batches to the configured size', async () => {
  const transport = batchTransport(); add(1); add(2);
  queueState.config.projects.example.delivery!.batch!.max = 1;
  await withQueueRoot(async () => {
    expect((await run()).delivered).toBe(2);
    expect(transport.runs).toHaveLength(0);
  });
});

it('skips an entirely conflicting batch without requesting CI', async () => {
  const transport = batchTransport(); add(1); add(2);
  transport.failing.add(1); transport.failing.add(2);
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 0, skipped: 2 });
    expect(transport.runs).toHaveLength(0);
  });
});

function onGreenBatch(action: (value: ReturnType<typeof ci.ciSnapshot>) => void) {
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => {
    const value = observe(config, request);
    if (request.mode === 'head' && value.status === 'success') action(value);
    return value;
  });
}

it('uses the serial path for the tail after a full batch', async () => {
  const transport = batchTransport(); for (const number of [1, 2, 3, 4]) add(number);
  await withQueueRoot(async () => {
    expect((await run()).delivered).toBe(4);
    expect(queueState.merged).toEqual([1, 2, 3, 4]); expect(transport.runs).toHaveLength(1);
  });
});

it('propagates rate limits and reports uncertain preparation failures', async () => {
  const transport = batchTransport(); add(1); add(2);
  const { GithubRateLimit } = await import('../../src/github/github-process.js');
  transport.hooks.onCommit = () => { throw new GithubRateLimit('quota'); };
  await withQueueRoot(async () => {
    await expect(run()).rejects.toThrow('quota');
    transport.hooks.onCommit = () => { throw new Error('disk unavailable'); };
    expect(await run()).toMatchObject({ delivered: 0, skipped: 2, entries: [
      { next: expect.stringContaining('uncertain') }, { next: expect.stringContaining('uncertain') },
    ] });
  });
});

it('requeues when the base moves before publication without deleting an unpublished ref', async () => {
  const transport = batchTransport(); add(1); add(2);
  transport.hooks.onCommit = () => { queueState.liveBase = 'a'.repeat(40); };
  await withQueueRoot(async () => {
    const result = await run();
    expect(result.entries).toHaveLength(2);
    expect(transport.refs.size).toBe(0); expect(transport.runs).toHaveLength(0);
  });
});


it('dispatches the single-delivery fallback with full candidate identity on the main workflow', async () => {
  batchTransport(); add(1);
  const pull = queueState.pulls.get(1)!;
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  const requests: string[][] = [];
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] === 'workflow') requests.push([...args]);
    return transport(command, args, options);
  });
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => ({ ...observe(config, request),
    base_ref: 'main', status: requests.length ? 'success' : 'no-run', run: requests.length ? observe(config, request).run : null }));
  const contract = vi.spyOn(api, 'ciApi').mockReturnValue({ content: Buffer.from(readFileSync('.github/workflows/check.yml', 'utf8')).toString('base64') });
  try {
    await withQueueRoot(async () => {
      expect(await run()).toMatchObject({ delivered: 1, skipped: 0 });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toEqual(['workflow', 'run', 'check.yml', '--repo', 'maddevsio/i247', '--ref', 'main',
        '--field', 'runner_lane=candidate', '--field', `expected_sha=${pull.head.sha}`,
        '--field', `candidate_short_sha=${pull.head.sha.slice(0, 7)}`, '--field', 'candidate_ref=feature-1', '--field', 'candidate_pr=1',
        '--field', `expected_merge=${'c'.repeat(40)}`, '--field', `expected_base=${'b'.repeat(40)}`,
        '--field', 'merge_short_sha=ccccccc', '--field', 'base_short_sha=bbbbbbb']);
    });
  } finally { contract.mockRestore(); }
});
