import { sense } from '../../src/sensors/sense.js';
import { afterEach, expect, it, vi } from 'vitest';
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
  config.projects.example.sensors = { 'lead-time': sensorConfigSchema.parse({ thresholds: [{ path: 'maxLeadTimeMs', above: 1 }] }) };
  const report = await sense(config, 'example', 'lead-time');
  expect(report.sensors[0]).toMatchObject({ actNow: true, data: { maxLeadTimeMs: 7200000, tasks: [{ startedAt, readyAt: null, deliveredAt, startToReadyMs: null, readyToDeliveredMs: null }] } });
  expect(read.mock.calls[0][0]).toContain('state=all');
  state.delivery = undefined;
  state.execution.startedAt = null;
  expect((await sense(config, 'example', 'lead-time')).sensors[0]).toMatchObject({ actNow: false, data: { maxLeadTimeMs: null, tasks: [{ readyAt: null, leadTimeMs: null }] } });
  state.execution = undefined;
  await sense(config, 'example', 'lead-time');
  config.projects.example.githubReadiness = undefined;
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ source: null, tasks: [] });
});

it('ports the latest green main run stages and completed slowest test artifact', async () => {
  const config = configuration();
  const run = nativeCiEvidence().run;
  const read = vi.spyOn(api, 'ciApi').mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [run] } : { default_branch: 'main' });
  const result = { version: 1 as const, sha: run.head_sha, run: String(run.id), attempt: String(run.run_attempt), ref: 'main', pr: '', expected_stages: [], links: [],
    stages: [{ name: 'tests', status: 'passed' as const, duration_ms: 150, diagnostic: null, metrics: {} }, { name: 'skipped', status: 'skipped' as const, duration_ms: null, diagnostic: null, metrics: {} }] };
  const check = vi.spyOn(artifacts, 'readCheckArtifact').mockReturnValue(result);
  const tests = vi.spyOn(artifacts, 'readCiArtifact').mockImplementation((_repo, _run, _name, _file, parse) => parse({ final: true, files: [{ file: 'b', duration_ms: 1 }, { file: 'c', duration_ms: 10 }, { file: 'a', duration_ms: 10 }] }));
  config.projects.example.sensors = { 'ci-times': sensorConfigSchema.parse({ audience: ['supervisor'], thresholds: [{ path: 'maxTestMs', above: 9 }, { path: 'maxStepMs', above: 100 }] }) };
  const report = await sense(config, 'example', 'ci-times', 'supervisor');
  expect(report.sensors[0]).toMatchObject({ actNow: true, data: { maxStepMs: 150, maxTestMs: 10, slowestTests: [{ file: 'a' }, { file: 'c' }, { file: 'b' }] } });
  expect(read.mock.calls[1][0]).toContain('branch=main&event=push&status=success');
  expect(check).toHaveBeenCalledWith(config.projects.example.githubReadiness!.ciSource!.repository, { sha: run.head_sha, run: String(run.id), attempt: String(run.run_attempt) });
  expect((await sense(config, 'example', 'ci-times', 'reviewer')).sensors).toEqual([]);
  check.mockReturnValue(null); tests.mockReturnValue(null);
  expect((await sense(config, 'example', 'ci-times')).sensors[0]).toMatchObject({ actNow: false, data: { steps: null, slowestTests: null, maxTestMs: null } });
  check.mockReturnValue({ ...result, stages: [] });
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
