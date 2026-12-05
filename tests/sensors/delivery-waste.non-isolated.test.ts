import { nativeCiEvidence } from '../fixtures/fixture.js';
import * as api from '../../src/ci/ci-api.js';
import { deliveryWaste } from '../../src/sensors/delivery-waste.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as receipts from '../fixtures/github-fixture.js';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as graphql from '../../src/github/github-graphql.js';
import { configuration } from '../fixtures/config-fixture.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import { deliveryLogPath } from '../../src/delivery/delivery-step-log.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const merge = 'd'.repeat(40);
const mergedAt = '2026-11-16T10:00:00Z';
const attempt = '3f10edc0-9333-42c4-8ad8-38c774679824';

function fixture() {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-16T12:00:00Z'));
  const config = configuration(), state = receipts.canonicalState();
  const root = temporaryDirectory('delivery-waste-');
  onTestFinished(root.remove);
  config.root = root.path;
  const installation = issueInstallation(config);
  const persist = () => installation.seed(state, receipts.canonicalText);
  const head = 'a'.repeat(40);
  state.delivery = { pr: 17, sha: head, at: mergedAt };
  state.decisions = [{ id: 'review', pr: 17, assignmentId: 'rev', purpose: 'review', role: 'reviewer', sessionId: 'review', sha: head,
    requirementsHash: state.requirements.hash, workCycle: 1, scope: ['TASK-REVIEW'], verdict: 'passed', evidence: [receipts.taskUrl()], reason: 'Approved', at: '2026-11-16T09:00:00Z', revokedAt: null }];
  persist();
  const run = nativeCiEvidence().run;
  const runs = [1, 2, 3].map(id => ({ ...run, id, display_title: `PR #17 · merge ${'d'.repeat(7)} · head ${head.slice(0, 7)} · base ${(id === 3 ? 'c' : 'b').repeat(7)} · Checks`, created_at: `2026-11-16T0${id}:00:00Z` }));
  runs[1].created_at = runs[0].created_at;
  vi.spyOn(observation, 'githubPages').mockImplementation(() => [
    { number: 8, html_url: receipts.taskUrl(), body: receipts.canonicalText },
    { number: 9, html_url: receipts.taskUrl(9), body: null }, { number: 10, html_url: receipts.taskUrl(10), body: null, pull_request: {} }]);
  const read = vi.spyOn(api, 'ciApi').mockImplementation(path => {
    if (path.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    throw new Error(`Unexpected sensor request: ${path}`);
  });
  const facts = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: { pr0: { mergedAt, mergeCommit: { oid: merge } } } });
  return { config, state, runs, read, facts, persist, installation };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('computes runs/delivery, observed base changes and decided-to-merged lag with configurable thresholds', async () => {
  const { config, read } = fixture();
  config.sensors = { 'delivery-waste': sensorConfigSchema.parse({ windowDays: 1, thresholds: [{ path: 'runsPerDelivery', above: 2 }] }) };
  const result = await sense(config, 'example', 'delivery-waste');
  expect(result.sensors[0]).toMatchObject({ actNow: true, data: { since: '2026-11-15T12:00:00.000Z', deliveredPrs: 1, candidateRuns: 3,
    runsPerDelivery: 3, baseMoveReruns: 1, medianDecidedToMergedMs: 3600000, maxDecidedToMergedMs: 3600000, medianBatchSize: null } });
  expect(renderSense(result)).toContain('runs/delivery 3; base-move reruns 1; decided→merged median 1h0m');
  expect(read.mock.calls.some(([path]) => path.includes('created='))).toBe(true);
});

it('counts shared batch runs once and reports retained delivered batch positions', () => {
  const { config, state, runs, persist } = fixture();
  state.deliveryVerification = { pr: 17, head: state.delivery!.sha, expectedBase: 'b'.repeat(40), testedMerge: 'c'.repeat(40), mergeCommit: merge, actualParent: 'b'.repeat(40), status: 'matched', warning: null, at: state.delivery!.at,
    batch: { candidate: runs[0].head_sha, run: runs[0].html_url, position: 2 } };
  runs[0].head_branch = `i247/batch/${runs[0].head_sha}`;
  runs[0].display_title = 'batch';
  runs[0].run_attempt = 2;
  persist();
  expect(deliveryWaste(config)).toMatchObject({ candidateRuns: 4, medianBatchSize: 2, maxBatchSize: 2 });
  state.deliveryVerification.status = 'mismatch';
  persist();
  expect(deliveryWaste(config)).toMatchObject({ batchScope: 'unknown', medianBatchSize: null });
  state.deliveryVerification.status = 'matched';
  state.deliveryVerification.mergeCommit = 'e'.repeat(40);
  persist();
  expect(deliveryWaste(config)).toMatchObject({ batchScope: 'unknown' });
  state.deliveryVerification.mergeCommit = merge;
  delete state.deliveryVerification.batch;
  persist();
  expect(deliveryWaste(config)).toMatchObject({ batchScope: 'unknown' });
});

it('leaves missing delivery and decision observations unknown', () => {
  const { config, state, facts, persist } = fixture();
  state.decisions[0].revokedAt = state.delivery!.at;
  persist();
  expect(deliveryWaste(config)).toMatchObject({ medianDecidedToMergedMs: null });
  state.decisions[0].revokedAt = null;
  state.decisions[0].sha = 'e'.repeat(40);
  persist();
  expect(deliveryWaste(config).medianDecidedToMergedMs).toBeNull();
  state.decisions[0].sha = state.delivery!.sha;
  state.decisions[0].verdict = 'failed';
  persist();
  expect(deliveryWaste(config).medianDecidedToMergedMs).toBeNull();
  state.decisions[0].verdict = 'passed';
  state.decisions[0].pr = 18;
  persist();
  expect(deliveryWaste(config).medianDecidedToMergedMs).toBeNull();
  state.decisions[0].pr = 17;
  state.decisions[0].at = '2026-11-16T11:00:00Z';
  persist();
  expect(deliveryWaste(config).medianDecidedToMergedMs).toBeNull();
  for (const mergedAt of [null, '2026-11-01T00:00:00Z', '2026-11-17T00:00:00Z']) {
    facts.mockReturnValue({ repository: { pr0: { mergedAt } } });
    expect(deliveryWaste(config)).toMatchObject({ deliveredPrs: 0, runsPerDelivery: null });
  }
  facts.mockReturnValue({ repository: {} });
  expect(deliveryWaste(config).runsPerDelivery).toBeNull();
  state.delivery = undefined;
  persist();
  expect(deliveryWaste(config).runsPerDelivery).toBeNull();
  config.githubReadiness = undefined;
  expect(deliveryWaste(config)).toMatchObject({ runsPerDelivery: null, reason: 'CI source not configured.' });
});

it('refuses to infer complete metrics from incomplete run collections and unmatched identities', () => {
  const { config, read, runs } = fixture();
  const normal = read.getMockImplementation()!;
  read.mockImplementation(path => path.includes('/runs?') ? { total_count: 1, workflow_runs: [] } : normal(path));
  expect(deliveryWaste(config).reason).toBe('Run collection incomplete.');
  for (const title of ['checkout', `PR #18 · merge ddddddd · head aaaaaaa · base bbbbbbb · Checks`]) {
    for (const run of runs) run.display_title = title;
    read.mockImplementation(normal);
    expect(deliveryWaste(config)).toMatchObject({ candidateRuns: 0 });
  }
  runs[0].display_title = 'PR #17 · merge ddddddd · head eeeeeee · base bbbbbbb · Checks';
  expect(deliveryWaste(config)).toMatchObject({ candidateRuns: 1, baseMoveReruns: 0 });
  runs[2].display_title = 'PR #17 · merge ddddddd · head aaaaaaa · base ccccccc · Checks';
  delete (runs[0] as { display_title?: string }).display_title;
  runs[1].display_title = runs[2].display_title;
  runs[1].created_at = '2026-11-16T11:00:00Z';
  read.mockImplementation(normal);
  expect(deliveryWaste(config)).toMatchObject({ candidateRuns: 1 });
});

function timingSteps() {
  const identity = { pr: 17, issue: 8, sha: 'a'.repeat(40), scope: 'single', attempt };
  const base = 'b'.repeat(40);
  return [
    { ...identity, step: 'start', at: '2026-11-16T09:10:00Z' },
    { ...identity, step: 'candidate-green', base, tested: identity.sha, at: '2026-11-16T09:50:00Z', run: 42, runAttempt: 1 },
    { ...identity, step: 'merged', base, mergeCommit: merge, ciApplicable: true, at: '2026-11-16T10:00:01Z' },
  ];
}

function writeSteps(config: ReturnType<typeof configuration>, steps: unknown[]) {
  const path = deliveryLogPath(config);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, steps.map(step => JSON.stringify(step)).join('\n') + '\n');
}

it('uses the confirmed attempt, ignores stale candidates and alerts over configured thresholds', async () => {
  const { config } = fixture();
  const [start, green, confirmed] = timingSteps();
  const retry = 'f3c32892-9aea-4187-b261-b61e569d1d08';
  writeSteps(config, [{ ...green, base: 'e'.repeat(40), at: start.at }, start, green, confirmed,
    { ...confirmed, issue: 18 }, { ...confirmed, pr: 18 }, { ...confirmed, sha: 'e'.repeat(40) },
    { ...green, attempt: retry }, { ...confirmed, attempt: retry, mergeCommit: 'e'.repeat(40) },
    { ...green, attempt: undefined, at: mergedAt },
  ]);
  config.sensors = { 'delivery-waste': sensorConfigSchema.parse({ windowDays: 1, thresholds: [
    { path: 'maxDecidedToStartMs', above: 599999 }, { path: 'maxCandidateGreenToMergedMs', above: 599999 }] }) };
  const result = await sense(config, 'example', 'delivery-waste');
  expect(result.sensors[0]).toMatchObject({ actNow: true, data: { medianDecidedToStartMs: 600000, maxDecidedToStartMs: 600000,
    medianCandidateGreenToMergedMs: 600000, maxCandidateGreenToMergedMs: 600000, decidedToStartSamples: 1, candidateGreenToMergedSamples: 1, batchScope: 'not-applicable' } });
  expect(renderSense(result)).toContain('decided→start median 10m (1/1), max 10m; green→merged median 10m (1/1), max 10m; batch not applicable');
});

it.each([
  { name: 'inside the GitHub merge second', mergeAt: mergedAt, greenAt: '10:00:00.150', readbackAt: '10:00:00.880', expected: 0 },
  { name: 'after the local merge readback', mergeAt: mergedAt, greenAt: '10:00:00.950', readbackAt: '10:00:00.880', expected: null },
  { name: 'in a later second', mergeAt: mergedAt, greenAt: '10:00:01.100', readbackAt: '10:00:02.000', expected: null },
  { name: 'after a precise merge time', mergeAt: '2026-11-16T10:00:00.100Z', greenAt: '10:00:00.150', readbackAt: '10:00:00.880', expected: null },
])('measures green CI $name with the available timestamp precision', async ({ mergeAt, greenAt, readbackAt, expected }) => {
  const { config, facts } = fixture();
  facts.mockReturnValue({ repository: { pr0: { mergedAt: mergeAt, mergeCommit: { oid: merge } } } });
  const [start, green, confirmed] = timingSteps();
  writeSteps(config, [{ ...start, at: '2026-11-16T10:00:00.100Z' }, { ...green, at: `2026-11-16T${greenAt}Z` },
    { ...confirmed, at: `2026-11-16T${readbackAt}Z` }]);
  const result = await sense(config, 'example', 'delivery-waste');
  expect(result.sensors[0].data).toMatchObject({ decidedToStartSamples: 1, medianCandidateGreenToMergedMs: expected,
    maxCandidateGreenToMergedMs: expected, candidateGreenToMergedSamples: expected === null ? 0 : 1 });
  expect(renderSense(result)).toContain(expected === null ? 'green→merged unknown (0/1)' : 'green→merged median 0m (1/1)');
});

it('reports partial timing and scope coverage when historical receipts had no confirmed attempt', () => {
  const { config, state, facts, installation } = fixture();
  const head2 = 'e'.repeat(40), mergedAt2 = '2026-11-16T10:05:00Z';
  const second = receipts.canonicalState(18);
  second.delivery = { pr: 18, sha: head2, at: mergedAt2 };
  second.deliveryVerification = { pr: 18, head: head2, status: 'unknown', at: mergedAt2,
    expectedBase: null, testedMerge: null, mergeCommit: null, actualParent: null, warning: null };
  second.decisions = [{ ...state.decisions[0], pr: 18, sha: head2, at: '2026-11-16T09:30:00Z' }];
  installation.seed(second, receipts.canonicalText);
  vi.spyOn(observation, 'githubPages').mockReturnValue([
    { number: 8, html_url: receipts.taskUrl(), body: receipts.canonicalText },
    { number: 18, html_url: receipts.taskUrl(18), body: receipts.canonicalText },
  ]);
  facts.mockReturnValue({ repository: { pr0: { mergedAt, mergeCommit: { oid: merge } }, pr1: { mergedAt: mergedAt2 } } });
  const [start, green, confirmed] = timingSteps();
  writeSteps(config, [start, green, { ...confirmed, ciApplicable: false },
    { at: green.at, pr: 18, issue: 18, sha: head2, step: 'candidate-green', run: 42 }]);
  expect(deliveryWaste(config)).toMatchObject({ deliveredPrs: 2, decidedToMergedSamples: 2, decidedToStartSamples: 1,
    medianCandidateGreenToMergedMs: null, candidateGreenToMergedSamples: 0, batchScope: 'unknown', knownBatchScopeDeliveries: 1 });
});
