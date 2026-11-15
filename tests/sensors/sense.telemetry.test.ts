import { sense, renderSense } from '../../src/sensors/sense.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as graphql from '../../src/github/github-graphql.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as api from '../../src/ci/ci-api.js';
import * as artifacts from '../../src/ci/ci-brief.js';
import { configuration } from '../fixtures/config-fixture.js';
import { canonicalState, canonicalText, taskUrl } from '../fixtures/github-fixture.js';
import { replaceBodyState } from '../../src/github/github-body.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { sensorConfigSchema } from '../../src/sensors/sensor-config.js';

afterEach(() => vi.restoreAllMocks());

it('reports retained lifecycle timestamps and signals measured lead time', async () => {
  const config = configuration();
  const state = canonicalState();
  const startedAt = '2026-11-10T20:00:00Z';
  const deliveredAt = '2026-11-10T22:00:00Z';
  state.execution = { assignmentId: state.assignment!.id, workCycle: 1, startedAt, progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null };
  state.delivery = { pr: 17, sha: 'a'.repeat(40), at: deliveredAt };
  const row = () => ({ number: 8, html_url: taskUrl(), body: replaceBodyState(canonicalText, state) });
  const read = vi.spyOn(observation, 'github').mockImplementation(() => [row(), { number: 9, html_url: taskUrl(9), body: null }, { ...row(), pull_request: {} }]);
  const facts = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: { pr0: { mergedAt: deliveredAt }, ci0: { statusCheckRollup: { contexts: { nodes: [{ name: 'check', conclusion: 'SUCCESS', completedAt: '2026-11-10T21:00:00Z' }] } } } } });
  config.projects.example.sensors = { 'lead-time': sensorConfigSchema.parse({ thresholds: [{ path: 'maxLeadTimeMs', above: 1 }] }) };
  const report = await sense(config, 'example', 'lead-time');
  expect(report.sensors[0]).toMatchObject({ actNow: true, data: { maxLeadTimeMs: 7200000, tasks: [{ startedAt, readyAt: '2026-11-10T21:00:00Z', deliveredAt, startToReadyMs: 3600000, readyToDeliveredMs: 3600000 }] } });
  expect(renderSense(report)).toContain('start→ready median 1h0m, max 1h0m');
  expect(renderSense(report)).toMatch(/^lead-time: start→ready .* · act-now=yes\n$/);
  expect(read.mock.calls[0][0]).toContain('state=all');
  expect(read).toHaveBeenCalledTimes(1);
  expect(facts).toHaveBeenCalledTimes(1);
  expect(facts.mock.calls[0][0]).toContain('pullRequest(number: 17)');
  expect(facts.mock.calls[0][0]).toContain('object(expression: "' + state.delivery.sha + '")');
  facts.mockReturnValue({ repository: { pr0: { mergedAt: deliveredAt }, ci0: { statusCheckRollup: { contexts: { nodes: [{}, { name: 'other', conclusion: 'SUCCESS', completedAt: deliveredAt }, { name: 'check', conclusion: 'FAILURE', completedAt: deliveredAt }] } } } } });
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: null }] });
  config.projects.example.githubReadiness!.requiredChecks = [];
  await sense(config, 'example', 'lead-time');
  state.decisions = [{ id: 'accepted', pr: 17, assignmentId: 'accept', purpose: 'acceptance', role: 'acceptor', sessionId: 'acceptor', sha: state.delivery!.sha,
    requirementsHash: state.requirements.hash, workCycle: 1, scope: ['TASK-ACCEPTANCE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Accepted', at: '2026-11-10T21:30:00Z', revokedAt: null }];
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: '2026-11-10T21:30:00Z', readyToDeliveredMs: 1800000 }] });
  state.decisions[0].revokedAt = deliveredAt;
  await sense(config, 'example', 'lead-time');
  state.decisions[0].sha = 'b'.repeat(40);
  await sense(config, 'example', 'lead-time');
  state.decisions[0].verdict = 'failed';
  await sense(config, 'example', 'lead-time');
  state.decisions[0].purpose = 'review';
  await sense(config, 'example', 'lead-time');
  facts.mockReturnValue({ repository: { pr0: null, ci0: { statusCheckRollup: null } } });
  await sense(config, 'example', 'lead-time');
  facts.mockReturnValue({ repository: { pr0: null, ci0: null } });
  await sense(config, 'example', 'lead-time');
  facts.mockReturnValue({ repository: { pr0: null, ci0: { mergedAt: null } } });
  await sense(config, 'example', 'lead-time');
  state.delivery = undefined;
  state.execution.startedAt = null;
  expect((await sense(config, 'example', 'lead-time')).sensors[0]).toMatchObject({ actNow: false, data: { maxLeadTimeMs: null, tasks: [{ readyAt: null, leadTimeMs: null }] } });
  state.execution = undefined;
  expect(renderSense(await sense(config, 'example', 'lead-time'))).toContain('median unknown');
  config.projects.example.githubReadiness = undefined;
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ source: null, tasks: [] });
});

it('ports the latest green full dispatch run stages and completed slowest test artifact', async () => {
  const config = configuration();
  const run = nativeCiEvidence().run;
  const read = vi.spyOn(api, 'ciApi').mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [run] } : path.includes('/pulls/') ? { merged_at: '2026-11-10T22:00:00Z', head: { sha: run.head_sha } } : { jobs: [{ steps: [{ name: 'checkout' }, { name: `Verify candidate identity · PR #17 · merge ${'b'.repeat(40)} · head ${run.head_sha} · base ${'c'.repeat(40)} · Checks` }] }] });
  const result = { version: 1 as const, sha: run.head_sha, run: String(run.id), attempt: String(run.run_attempt), ref: 'main', pr: '', expected_stages: [], links: [],
    stages: [{ name: 'tests', status: 'passed' as const, duration_ms: 150, diagnostic: null, metrics: {} }, { name: 'skipped', status: 'skipped' as const, duration_ms: null, diagnostic: null, metrics: {} }] };
  const check = vi.spyOn(artifacts, 'readCheckArtifact').mockReturnValue(result);
  const tests = vi.spyOn(artifacts, 'readCiArtifact').mockImplementation((_repo, _run, _name, _file, parse) => parse({ final: true, files: [{ file: 'b', duration_ms: 1 }, { file: 'c', duration_ms: 10 }, { file: 'a', duration_ms: 10 }] }));
  config.projects.example.sensors = { 'ci-times': sensorConfigSchema.parse({ audience: ['supervisor'], thresholds: [{ path: 'maxTestMs', above: 9 }, { path: 'maxStepMs', above: 100 }] }) };
  const report = await sense(config, 'example', 'ci-times', 'supervisor');
  expect(report.sensors[0]).toMatchObject({ actNow: true, data: { maxStepMs: 150, maxTestMs: 10, slowestTests: [{ file: 'a' }, { file: 'c' }, { file: 'b' }] } });
  expect(read.mock.calls[0][0]).toContain('event=workflow_dispatch&status=success');
  expect(check).toHaveBeenCalledWith(config.projects.example.githubReadiness!.ciSource!.repository, { sha: 'b'.repeat(40), run: String(run.id), attempt: String(run.run_attempt) });
  expect(renderSense(report)).toContain('steps median 0m, max 0m');
  expect(renderSense(report)).toMatch(/^ci-times: steps median .* · act-now=yes\n$/);
  expect((await sense(config, 'example', 'ci-times', 'reviewer')).sensors).toEqual([]);
  check.mockReturnValue(null); tests.mockReturnValue(null);
  expect((await sense(config, 'example', 'ci-times')).sensors[0]).toMatchObject({ actNow: false, data: { run: null, steps: null, slowestTests: null, maxTestMs: null } });
  check.mockReturnValue({ ...result, stages: [{ ...result.stages[0], duration_ms: null }] });
  expect((await sense(config, 'example', 'ci-times')).sensors[0].data).toMatchObject({ maxStepMs: null });
  check.mockReturnValue({ ...result, stages: [{ ...result.stages[0], status: 'skipped' }] });
  await sense(config, 'example', 'ci-times');
  check.mockReturnValue({ ...result, stages: [] });
  await sense(config, 'example', 'ci-times');
  const normalRead = read.getMockImplementation()!;
  read.mockImplementation(path => path.includes('/pulls/') ? { merged_at: null, head: { sha: run.head_sha } } : normalRead(path));
  expect((await sense(config, 'example', 'ci-times')).sensors[0].data).toMatchObject({ run: null });
  read.mockImplementation(path => path.includes('/pulls/') ? { merged_at: '2026-11-10T22:00:00Z', head: { sha: 'c'.repeat(40) } } : normalRead(path));
  await sense(config, 'example', 'ci-times');
  read.mockImplementation(path => path.includes('/jobs?') ? { jobs: [{}] } : normalRead(path));
  await sense(config, 'example', 'ci-times');
  read.mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [] } : { default_branch: 'main' });
  expect((await sense(config, 'example', 'ci-times')).sensors[0].data).toMatchObject({ run: null });
  config.projects.example.githubReadiness = undefined;
  await sense(config, 'example', 'ci-times');
});

it('keeps coordinator turns unknown without a reliable activity source', async () => {
  const config = configuration();
  config.projects.example.sensors = { 'coordinator-turn-rate': sensorConfigSchema.parse({ thresholds: [{ path: 'turnsPerHour', above: 0 }] }) };
  expect((await sense(config, 'example', 'coordinator-turn-rate')).sensors[0]).toMatchObject({ actNow: false, data: { turnsPerHour: null, source: null } });
});
