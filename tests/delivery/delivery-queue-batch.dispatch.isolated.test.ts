import { expect, it, vi } from 'vitest';
import * as queue from '../fixtures/delivery-queue-fixture.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import * as ci from '../../src/ci/ci.js';
import * as api from '../../src/ci/ci-api.js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const workflowContract = readFileSync(new URL('../../.github/workflows/check.yml', import.meta.url), 'utf8');

function captureWorkflowRequests() {
  const requests: string[][] = [];
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] === 'workflow') requests.push([...args]);
    return transport(command, args, options);
  });
  return requests;
}


it('reuses current merge-result CI for an effective singleton without publishing or dispatching a batch', async () => {
  const transport = batchTransport(); queue.add(1);
  const requests = captureWorkflowRequests();
  await queue.withQueueRoot(async () => {
    expect(await queue.run()).toMatchObject({ delivered: 1, skipped: 0 });
    expect(requests).toEqual([]);
    expect(transport.refs.size).toBe(0);
    expect(vi.mocked(ci.ciSnapshot).mock.calls.every(([, request]) => request.mode !== 'head')).toBe(true);
  });
});

it.each(['missing', 'changed-head', 'changed-base', 'invalid-workflow'])('keeps singleton CI admission guarded for %s', async condition => {
  batchTransport(); queue.add(1);
  const pull = queue.queueState.pulls.get(1)!;
  if (condition === 'changed-head') {
    pull.head.sha = 'f'.repeat(40);
    queue.edit(1, state => {
      state.progress!.sha = pull.head.sha;
      for (const decision of state.decisions) decision.sha = pull.head.sha;
      for (const request of state.requests) request.publication!.sha = pull.head.sha;
    });
  }
  if (condition === 'changed-base') queue.queueState.liveBase = 'd'.repeat(40);
  const base = queue.queueState.liveBase;
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  const requests = captureWorkflowRequests();
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => ({ ...observe(config, request),
    base_ref: 'main', status: requests.length ? 'success' : 'no-run', run: requests.length ? observe(config, request).run : null }));
  const contract = vi.spyOn(api, 'ciApi').mockReturnValue({ content: Buffer.from(condition === 'invalid-workflow' ? '{}' : workflowContract).toString('base64') });
  try {
    await queue.withQueueRoot(async () => {
      const result = await queue.run();
      if (condition === 'invalid-workflow') {
        expect(result).toMatchObject({ delivered: 0, skipped: 1 });
        expect(result.entries[0].next).toContain('no candidate-dispatch contract');
        expect(requests).toEqual([]);
        return;
      }
      expect(result).toMatchObject({ delivered: 1, skipped: 0 });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toEqual(['workflow', 'run', 'check.yml', '--repo', 'maddevsio/i247', '--ref', 'main',
        '--field', 'runner_lane=candidate', '--field', `expected_sha=${pull.head.sha}`,
        '--field', `candidate_short_sha=${pull.head.sha.slice(0, 7)}`, '--field', 'candidate_ref=feature-1', '--field', 'candidate_pr=1',
        '--field', `expected_merge=${'c'.repeat(40)}`, '--field', `expected_base=${base}`,
        '--field', 'merge_short_sha=ccccccc', '--field', `base_short_sha=${base.slice(0, 7)}`]);
    });
  } finally { contract.mockRestore(); }
});

it('dispatches batch identity with every member PR and the recorded base', async () => {
  batchTransport(); queue.add(1); queue.add(2);
  const requests = captureWorkflowRequests();
  await queue.withQueueRoot(async () => {
    expect(await queue.run()).toMatchObject({ delivered: 2, skipped: 0 });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toEqual(expect.arrayContaining(['--field', 'candidate_pr=', '--field', 'candidate_batch=#1 #2',
      '--field', `base_short_sha=${'b'.repeat(7)}`, '--field', 'runner_lane=candidate']));
    expect(requests[0].join(' ')).toContain('candidate_batch=#1 #2');
    expect(requests[0].join(' ')).not.toContain('candidate_pr=1');
  });
});
