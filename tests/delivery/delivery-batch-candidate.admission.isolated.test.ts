import { afterEach, expect, it, vi } from 'vitest';
import { add, edit, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport, interceptBatchCi } from '../fixtures/delivery-batch-fixture.js';

afterEach(() => { vi.restoreAllMocks(); });

const cases = ['failure', 'old-base', 'old-head', 'missing', 'pending', 'stale-decision', 'clean-base'] as const;

for (const stage of ['initial', 'late'] as const) it.each(cases)(`${stage} batch admission handles %s while eligible peers proceed`, async scenario => {
  vi.useFakeTimers();
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const transport = batchTransport();
  const bad = stage === 'initial' ? 1 : 2;
  const peer = stage === 'initial' ? 2 : 3;
  const introduce = () => {
    add(bad); if (stage === 'initial') add(peer);
    if (scenario !== 'stale-decision' && scenario !== 'clean-base') return;
    const head = 'f'.repeat(40);
    queueState.pulls.get(bad)!.head.sha = head;
    edit(bad, state => { state.progress!.sha = head; state.requests[0].publication!.sha = head; });
    queueState.cleanBaseMerge = scenario === 'clean-base';
  };
  if (stage === 'initial') introduce(); else { add(1); add(peer); }
  let waiting: string | undefined;
  let readback = false;
  interceptBatchCi((value, request) => {
    if (request.mode !== 'head') {
      if (request.pr !== String(bad) || scenario === 'clean-base' || scenario === 'stale-decision') return value;
      const failedStatus = scenario === 'pending' ? 'pending' : 'failure';
      return { ...value, status: scenario === 'missing' ? 'no-run' : failedStatus,
        base_sha: scenario === 'old-base' ? '0'.repeat(40) : queueState.liveBase,
        candidate_sha: scenario === 'old-head' ? '0'.repeat(40) : request.sha! };
    }
    if (stage !== 'late' || value.status !== 'success') return value;
    if (!waiting) {
      waiting = request.sha; introduce();
      return { ...value, status: 'pending', run: { ...value.run!, status: 'queued' } };
    }
    if (request.sha === waiting && !readback) {
      readback = true;
      return { ...value, status: 'pending', run: { ...value.run!, status: 'queued' } };
    }
    return value;
  });
  await withQueueRoot(async () => {
    const waiting = run();
    await vi.advanceTimersByTimeAsync(10);
    const result = await waiting;
    const rejected = scenario === 'failure' || scenario === 'stale-decision';
    let expected;
    if (stage === 'initial') expected = rejected ? [peer] : [bad, peer];
    else if (rejected) expected = [1, peer];
    else expected = [1, peer, bad];
    expect(queueState.merged, JSON.stringify(result)).toEqual(expected);
    expect(result.delivered).toBe(expected.length);
    expect(result.entries.filter(entry => entry.status === 'skipped').map(entry => entry.pr)).toEqual(rejected ? [bad] : []);
    if (scenario === 'failure') expect(result.entries.find(entry => entry.pr === bad)!.next).toContain('failed CI for current head and base');
    const candidates = stage === 'initial' ? 1 : 2;
    expect(transport.runs).toHaveLength(rejected ? candidates - 1 : candidates);
  });
});
