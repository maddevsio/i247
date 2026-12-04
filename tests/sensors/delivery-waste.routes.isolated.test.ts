import { add, observeQueueCommand, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import { actors, nativeCiEvidence } from '../fixtures/fixture.js';
import { batchTransport, interceptBatchCi } from '../fixtures/delivery-batch-fixture.js';
import { deliverySteps } from '../../src/delivery/delivery-step-log.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as graphql from '../../src/github/github-graphql.js';
import * as api from '../../src/ci/ci-api.js';
import { sense } from '../../src/sensors/sense.js';

const decideAt = '2026-11-16T08:58:00Z';
const startAt = new Date('2026-11-16T09:00:00Z');
const mergedAt = new Date('2026-11-16T09:02:00Z');
const direct = () => runTaskVerb(queueState.config, actors.coordinator, { command: 'deliver', projectId: 'example', issue: 1, pr: 1 });

afterEach(() => vi.useRealTimers());

function setMergeTime(at: Map<number, string>) {
  observeQueueCommand(args => {
    if (args?.[0] !== 'pr' || args[1] !== 'merge') return;
    vi.setSystemTime(mergedAt);
    at.set(Number(args[2]), mergedAt.toISOString());
  });
}

async function report(at: Map<number, string>) {
  vi.setSystemTime(new Date('2026-11-16T09:10:00Z'));
  vi.spyOn(observation, 'githubPages').mockReturnValue([...queueState.issues.values()]);
  const repository = Object.fromEntries([...at].map(([number, mergedAt], index) =>
    [`pr${index}`, { mergedAt, mergeCommit: { oid: queueState.pulls.get(number)!.merge_commit_sha } }]));
  vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository });
  vi.spyOn(api, 'ciApi').mockReturnValue({ total_count: 0, workflow_runs: [] });
  return sense(queueState.config, 'example', 'delivery-waste');
}

it.each(['direct', 'serial', 'batch'])('measures observed green CI through %s delivery and both digest renderers', async route => {
  const members = route === 'batch' ? [1, 2] : [1];
  const batch = route === 'batch' ? batchTransport() : undefined;
  if (batch) interceptBatchCi(snapshot => snapshot.status === 'no-run'
    ? { ...snapshot, status: 'success', run: nativeCiEvidence().run }
    : snapshot);
  for (const member of members) add(member, [], decideAt);
  await withQueueRoot(async () => {
    vi.useFakeTimers(); vi.setSystemTime(startAt);
    const at = new Map<number, string>();
    setMergeTime(at);
    if (route === 'direct') expect(direct()).toMatchObject({ merged: true });
    else {
      const pending = run();
      await vi.runAllTimersAsync();
      expect(await pending).toMatchObject({ delivered: members.length });
    }
    const steps = deliverySteps(queueState.config);
    expect(batch?.runs ?? queueState.dispatches).toEqual([]);
    for (const step of ['start', 'candidate-green', 'merged']) {
      expect(steps.filter(row => row.step === step).map(row => row.pr)).toEqual(members);
    }
    const digest = await report(at);
    expect(digest.sensors[0].data).toMatchObject({ deliveredPrs: members.length, decidedToStartSamples: members.length,
      candidateGreenToMergedSamples: members.length, medianDecidedToStartMs: 120000,
      batchScope: route === 'batch' ? 'batch' : 'not-applicable' });
    const timing = `green→merged median 2m (${members.length}/${members.length})`;
    expect(compactDigest(digest)).toContain(timing);
    expect(humanDigest({ ...digestFixture(), digest }, 'en', 'UTC')).toContain(timing);
    expect(compactDigest(digest)).toContain(route === 'batch' ? 'batch median 2 (2/2)' : 'batch not applicable');
  });
});

it('recovers an already-merged delivery with a pending canonical receipt and keeps the original attempt', async () => {
  add(1, [], decideAt);
  await withQueueRoot(async () => {
    const at = new Map<number, string>();
    vi.useFakeTimers(); vi.setSystemTime(startAt);
    setMergeTime(at);
    let failClose = true;
    observeQueueCommand(args => {
      if (failClose && args?.[0] === 'issue' && args[1] === 'close') throw new Error('Issue closure unavailable');
    });
    expect(direct).toThrow();
    expect(queueState.pulls.get(1)?.merged).toBe(true);
    failClose = false;
    expect(await run()).toMatchObject({ delivered: 1, skipped: 0 });
    expect(deliverySteps(queueState.config).map(row => row.step)).toEqual(['start', 'candidate-green', 'merged']);
    expect((await report(at)).sensors[0].data).toMatchObject({ candidateGreenToMergedSamples: 1, medianCandidateGreenToMergedMs: 120000 });
  });
});
