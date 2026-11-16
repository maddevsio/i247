import { setNativePriority } from '../fixtures/native-fixture.js';
import { add, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';


it('prepares a behind head once and delivers the verified merged candidate without repeating on rerun', async () => {
  await withQueueRoot(async () => {
    add(1); queueState.behind.add(1); queueState.prepareMerge = true; queueState.cleanBaseMerge = true;
    vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => ({ ...nativeCiEvidence(), candidate_sha: request.sha!, tested_sha: request.sha!, status: 'success' }));
    const first = await run();
    expect(first).toMatchObject({ delivered: 1, skipped: 0 });
    expect(first.entries[0].next).toContain('Verified merge and issue closure at ' + 'c'.repeat(40));
    expect((await run()).entries).toEqual([]);
    const commands = vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git').map(call => call[1]?.[0]);
    for (const operation of ['merge-tree', 'commit-tree', 'push']) expect(commands.filter(command => command === operation)).toHaveLength(1);
    expect(queueState.merged).toEqual([1]);
  });
});

it('refuses preparation when the live branch is unknown', async () => {
  add(1); queueState.behind.add(1); delete queueState.pulls.get(1)!.head.ref;
  expect((await run()).entries[0].next).toContain('worker: PR branch unknown');
});


it('reports the assigned owner and exact task-status command on lease rejection while later items proceed', async () => {
  await withQueueRoot(async () => {
    add(1); add(2); queueState.behind.add(1); queueState.prepareMerge = true; queueState.cleanBaseMerge = true; queueState.rejectPush = true;
    const result = await run();
    expect(result).toMatchObject({ skipped: 1, delivered: 1 });
    expect(result.entries[0].next).toContain('worker:');
    expect(result.entries[0].next).toContain('PR #1');
    expect(result.entries[0].next).toContain('i247 task-status --project example --issue 1');
    expect(queueState.merged).toEqual([2]);
  });
});


it('drains approved behind-base PRs in priority order with one dispatch each and fresh main before the next merge', async () => {
  vi.useFakeTimers();
  await withQueueRoot(async () => {
    Object.assign(queueState.config.projects.example.delivery.queue, { ciPollIntervalMs: 100, ciWaitTimeoutMs: 1000 });
    add(1); add(2); setNativePriority(queueState.native.issues.get(2)!, 'High'); queueState.behind.add(1); queueState.behind.add(2); queueState.prepareMerge = true; queueState.cleanBaseMerge = true; queueState.advanceBase = true;
    const polls = new Map<string, number>();
    vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => {
      const count = polls.get(request.pr!) ?? 0; polls.set(request.pr!, count + 1);
      const evidence = nativeCiEvidence();
      evidence.candidate_sha = request.sha!; evidence.tested_sha = request.sha!;
      evidence.run.head_sha = request.sha!; evidence.jobs[0].head_sha = request.sha!;
      if (count === 0) return { ...evidence, status: 'no-run', run: null };
      return { ...evidence, status: count === 1 ? 'pending' : 'success' };
    });
    const draining = run(); await vi.advanceTimersByTimeAsync(1000);
    expect(await draining).toMatchObject({ delivered: 2, skipped: 0 });
    expect(queueState.merged).toEqual([2, 1]); expect(queueState.dispatches).toEqual(['expected_sha=' + 'c'.repeat(39) + '1', 'expected_sha=' + 'c'.repeat(39) + '2']);
    expect([...queueState.parents.values()]).toEqual([`${candidateSha} ${'b'.repeat(40)}`, `${candidateSha} ${'e'.repeat(39)}2`]);
    expect(ci.ciSnapshot).toHaveBeenCalledTimes(6);
    expect((await run()).entries).toEqual([]); expect(queueState.merged).toEqual([2, 1]); expect(queueState.dispatches).toHaveLength(2);
  });
});

it('resumes after carry-over publication without repeating merge preparation or completed delivery', async () => {
  await withQueueRoot(async () => {
    add(1); queueState.behind.add(1); queueState.prepareMerge = true; queueState.cleanBaseMerge = true; queueState.failure = 'carry-publication';
    expect((await run()).skipped).toBe(1);
    expect(queueState.pulls.get(1)!.body).toContain('- [ ] Independent review passed'); expect(queueState.merged).toEqual([]);
    queueState.failure = ''; expect((await run()).delivered).toBe(1);
    expect(queueState.merged).toEqual([1]); expect(queueState.dispatches).toEqual([]);
    expect(vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git' && call[1]?.[0] === 'commit-tree')).toHaveLength(1);
  });
});
