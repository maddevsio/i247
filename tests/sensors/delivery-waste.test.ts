import { nativeCiEvidence } from '../fixtures/fixture.js';
import * as api from '../../src/ci/ci-api.js';
import { deliveryWaste } from '../../src/sensors/delivery-waste.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as receipts from '../fixtures/github-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as graphql from '../../src/github/github-graphql.js';
import { configuration } from '../fixtures/config-fixture.js';
import { replaceBodyState } from '../../src/publication/github-body.js';

function fixture() {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-16T12:00:00Z'));
  const config = configuration(), state = receipts.canonicalState();
  const head = 'a'.repeat(40), mergedAt = '2026-11-16T10:00:00Z';
  state.delivery = { pr: 17, sha: head, at: mergedAt };
  state.decisions = [{ id: 'review', pr: 17, assignmentId: 'rev', purpose: 'review', role: 'reviewer', sessionId: 'review', sha: head,
    requirementsHash: state.requirements.hash, workCycle: 1, scope: ['TASK-REVIEW'], verdict: 'passed', evidence: [receipts.taskUrl()], reason: 'Approved', at: '2026-11-16T09:00:00Z', revokedAt: null }];
  const run = nativeCiEvidence().run;
  const runs = [1, 2, 3].map(id => ({ ...run, id, display_title: `PR #17 · merge ${'d'.repeat(7)} · head ${head.slice(0, 7)} · base ${(id === 3 ? 'c' : 'b').repeat(7)} · Checks`, created_at: `2026-11-16T0${id}:00:00Z` }));
  runs[1].created_at = runs[0].created_at;
  vi.spyOn(observation, 'githubPages').mockImplementation(() => [
    { id: 8, html_url: receipts.taskUrl(), body: replaceBodyState(receipts.canonicalText, state) },
    { id: 9, html_url: receipts.taskUrl(9), body: null }, { id: 10, html_url: receipts.taskUrl(10), body: null, pull_request: {} }]);
  const read = vi.spyOn(api, 'ciApi').mockImplementation(path => {
    if (path.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    throw new Error(`Unexpected sensor request: ${path}`);
  });
  const facts = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: { pr0: { mergedAt } } });
  return { config, state, runs, read, facts };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('computes runs/delivery, observed base changes and decided-to-merged lag with configurable thresholds', async () => {
  const { config, read } = fixture();
  config.projects.example.sensors = { 'delivery-waste': sensorConfigSchema.parse({ windowDays: 1, thresholds: [{ path: 'runsPerDelivery', above: 2 }] }) };
  const result = await sense(config, 'example', 'delivery-waste');
  expect(result.sensors[0]).toMatchObject({ actNow: true, data: { since: '2026-11-15T12:00:00.000Z', deliveredPrs: 1, candidateRuns: 3,
    runsPerDelivery: 3, baseMoveReruns: 1, medianDecidedToMergedMs: 3600000, maxDecidedToMergedMs: 3600000, medianBatchSize: null } });
  expect(renderSense(result)).toContain('runs/delivery 3; base-move reruns 1; decided→merged median 1h0m');
  expect(read.mock.calls.some(([path]) => path.includes('created='))).toBe(true);
});

it('counts shared batch runs once and reports retained delivered batch positions', () => {
  const { config, state, runs } = fixture();
  state.deliveryVerification = { pr: 17, head: state.delivery!.sha, expectedBase: null, testedMerge: null, mergeCommit: null, actualParent: null, status: 'unknown', warning: null, at: state.delivery!.at,
    batch: { candidate: runs[0].head_sha, run: runs[0].html_url, position: 2 } };
  runs[0].head_branch = `i247/batch/${runs[0].head_sha}`;
  runs[0].display_title = 'batch';
  runs[0].run_attempt = 2;
  expect(deliveryWaste(config, 'example')).toMatchObject({ candidateRuns: 4, medianBatchSize: 2, maxBatchSize: 2 });
});

it('leaves missing delivery and decision observations unknown', () => {
  const { config, state, facts } = fixture();
  state.decisions[0].revokedAt = state.delivery!.at;
  expect(deliveryWaste(config, 'example')).toMatchObject({ medianDecidedToMergedMs: null });
  state.decisions[0].revokedAt = null;
  state.decisions[0].sha = 'e'.repeat(40);
  deliveryWaste(config, 'example');
  state.decisions[0].sha = state.delivery!.sha;
  state.decisions[0].verdict = 'failed';
  deliveryWaste(config, 'example');
  state.decisions[0].verdict = 'passed';
  state.decisions[0].pr = 18;
  deliveryWaste(config, 'example');
  state.decisions[0].pr = 17;
  state.decisions[0].at = '2026-11-16T11:00:00Z';
  deliveryWaste(config, 'example');
  for (const mergedAt of [null, '2026-11-01T00:00:00Z', '2026-11-17T00:00:00Z']) {
    facts.mockReturnValue({ repository: { pr0: { mergedAt } } });
    expect(deliveryWaste(config, 'example')).toMatchObject({ deliveredPrs: 0, runsPerDelivery: null });
  }
  facts.mockReturnValue({ repository: {} });
  deliveryWaste(config, 'example');
  state.delivery = undefined;
  deliveryWaste(config, 'example');
  config.projects.example.githubReadiness = undefined;
  expect(deliveryWaste(config, 'example')).toMatchObject({ runsPerDelivery: null, reason: 'CI source not configured.' });
});

it('refuses to infer complete metrics from incomplete run collections and unmatched identities', () => {
  const { config, read, runs } = fixture();
  const normal = read.getMockImplementation()!;
  read.mockImplementation(path => path.includes('/runs?') ? { total_count: 1, workflow_runs: [] } : normal(path));
  expect(deliveryWaste(config, 'example').reason).toBe('Run collection incomplete.');
  for (const title of ['checkout', `PR #18 · merge ddddddd · head aaaaaaa · base bbbbbbb · Checks`]) {
    for (const run of runs) run.display_title = title;
    read.mockImplementation(normal);
    expect(deliveryWaste(config, 'example')).toMatchObject({ candidateRuns: 0 });
  }
  runs[0].display_title = 'PR #17 · merge ddddddd · head eeeeeee · base bbbbbbb · Checks';
  expect(deliveryWaste(config, 'example')).toMatchObject({ candidateRuns: 1, baseMoveReruns: 0 });
  runs[2].display_title = 'PR #17 · merge ddddddd · head aaaaaaa · base ccccccc · Checks';
  delete (runs[0] as { display_title?: string }).display_title;
  runs[1].display_title = runs[2].display_title;
  runs[1].created_at = '2026-11-16T11:00:00Z';
  read.mockImplementation(normal);
  expect(deliveryWaste(config, 'example')).toMatchObject({ candidateRuns: 1 });
});

it('computes decided-to-start and green-to-merged gaps and alerts over configured thresholds', async () => {
  const { config } = fixture();
  const fs = await import('node:fs');
  const { temporaryDirectory } = await import('../fixtures/temp-directory.js');
  const temp = temporaryDirectory('delivery-waste-');
  try {
    config.projects.example.root = temp.path;
    fs.mkdirSync(`${temp.path}/.state/logs`, { recursive: true });
    fs.writeFileSync(`${temp.path}/.state/logs/delivery.jsonl`, [
      JSON.stringify({ at: '2026-11-16T09:10:00Z', pr: 17, issue: 17, sha: 'a'.repeat(40), step: 'start' }),
      JSON.stringify({ at: '2026-11-16T09:50:00Z', pr: 17, issue: 17, sha: 'a'.repeat(40), step: 'candidate-green' }),
    ].join('\n') + '\n');
    config.projects.example.sensors = { 'delivery-waste': sensorConfigSchema.parse({ windowDays: 1, thresholds: [
      { path: 'maxDecidedToStartMs', above: 599999 }, { path: 'maxCandidateGreenToMergedMs', above: 599999 }] }) };
    const result = await sense(config, 'example', 'delivery-waste');
    expect(result.sensors[0]).toMatchObject({ actNow: true, data: { medianDecidedToStartMs: 600000, maxDecidedToStartMs: 600000,
      medianCandidateGreenToMergedMs: 600000, maxCandidateGreenToMergedMs: 600000 } });
    expect(renderSense(result)).toContain('decided→start median 10m, max 10m; green→merged median 10m, max 10m');
  } finally { temp.remove(); }
});

it('attributes shared batch green evidence to every delivered member in the sensor', async () => {
  const { config, state, facts } = fixture();
  const fs = await import('node:fs');
  const { temporaryDirectory } = await import('../fixtures/temp-directory.js');
  const temp = temporaryDirectory('delivery-waste-batch-');
  try {
    const head2 = 'e'.repeat(40), mergedAt2 = '2026-11-16T10:05:00Z';
    const second = receipts.canonicalState(18);
    second.delivery = { pr: 18, sha: head2, at: mergedAt2 };
    second.decisions = [{ ...state.decisions[0], pr: 18, sha: head2, at: '2026-11-16T09:30:00Z' }];
    vi.spyOn(observation, 'githubPages').mockReturnValue([
      { id: 8, html_url: receipts.taskUrl(), body: replaceBodyState(receipts.canonicalText, state) },
      { id: 9, html_url: receipts.taskUrl(18), body: replaceBodyState(receipts.canonicalText, second) },
    ]);
    facts.mockReturnValue({ repository: { pr0: { mergedAt: '2026-11-16T10:00:00Z' }, pr1: { mergedAt: mergedAt2 } } });
    config.projects.example.root = temp.path;
    fs.mkdirSync(`${temp.path}/.state/logs`, { recursive: true });
    fs.writeFileSync(`${temp.path}/.state/logs/delivery.jsonl`, [
      { at: '2026-11-16T09:50:00Z', pr: 17, issue: 17, sha: state.delivery!.sha, step: 'candidate-green', run: 42 },
      { at: '2026-11-16T09:50:00Z', pr: 18, issue: 18, sha: head2, step: 'candidate-green', run: 42 },
    ].map(value => JSON.stringify(value)).join('\n') + '\n');
    expect(deliveryWaste(config, 'example')).toMatchObject({ deliveredPrs: 2, medianCandidateGreenToMergedMs: 750000, maxCandidateGreenToMergedMs: 900000 });
  } finally { temp.remove(); }
});
