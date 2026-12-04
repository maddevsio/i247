import { configWithSensorThresholds } from '../fixtures/sensors/thresholds.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import * as observation from '../../src/pr/pr-observation.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as graphql from '../../src/github/github-graphql.js';
import { configuration } from '../fixtures/config-fixture.js';
import { canonicalState, canonicalText, taskUrl } from '../fixtures/github-fixture.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';

afterEach(() => vi.restoreAllMocks());

it('reports retained lifecycle timestamps and signals measured lead time', async () => {
  const config = configuration();
  const installation = issueInstallation(config);
  const state = canonicalState();
  const persist = () => installation.seed(state, canonicalText);
  const startedAt = '2026-11-10T20:00:00Z';
  const deliveredAt = '2026-11-10T22:00:00Z';
  state.execution = { assignmentId: state.assignment!.id, workCycle: 1, startedAt, progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null };
  state.delivery = { pr: 17, sha: 'a'.repeat(40), at: deliveredAt };
  persist();
  const row = () => ({ number: 8, html_url: taskUrl(), body: canonicalText });
  const read = vi.spyOn(observation, 'github').mockImplementation(() => [row(), { number: 9, html_url: taskUrl(9), body: null }, { number: 461, html_url: taskUrl(461), body: 'Archived role records' }, { ...row(), pull_request: {} }]);
  const facts = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: { pr0: { mergedAt: deliveredAt }, ci0: { statusCheckRollup: { contexts: { nodes: [{ name: 'check', conclusion: 'SUCCESS', completedAt: '2026-11-10T21:00:00Z' }] } } } } });
  config.sensors = { 'lead-time': sensorConfigSchema.parse({ thresholds: [{ path: 'maxLeadTimeMs', above: 1 }] }) };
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
  config.githubReadiness!.requiredChecks = [];
  await sense(config, 'example', 'lead-time');
  state.decisions = [{ id: 'accepted', pr: 17, assignmentId: 'accept', purpose: 'acceptance', role: 'acceptor', sessionId: 'acceptor', sha: state.delivery!.sha,
    requirementsHash: state.requirements.hash, workCycle: 1, scope: ['TASK-ACCEPTANCE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Accepted', at: '2026-11-10T21:30:00Z', revokedAt: null }];
  persist();
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: '2026-11-10T21:30:00Z', readyToDeliveredMs: 1800000 }] });
  state.decisions[0].revokedAt = deliveredAt;
  persist();
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: null }] });
  state.decisions[0].sha = 'b'.repeat(40);
  persist();
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: null }] });
  state.decisions[0].verdict = 'failed';
  persist();
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: null }] });
  state.decisions[0].purpose = 'review';
  persist();
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ tasks: [{ readyAt: null }] });
  facts.mockReturnValue({ repository: { pr0: null, ci0: { statusCheckRollup: null } } });
  await sense(config, 'example', 'lead-time');
  facts.mockReturnValue({ repository: { pr0: null, ci0: null } });
  await sense(config, 'example', 'lead-time');
  facts.mockReturnValue({ repository: { pr0: null, ci0: { mergedAt: null } } });
  await sense(config, 'example', 'lead-time');
  state.delivery = undefined;
  state.execution.startedAt = null;
  persist();
  expect((await sense(config, 'example', 'lead-time')).sensors[0]).toMatchObject({ actNow: false, data: { maxLeadTimeMs: null, tasks: [{ readyAt: null, leadTimeMs: null }] } });
  state.execution = undefined;
  persist();
  expect(renderSense(await sense(config, 'example', 'lead-time'))).toContain('median unknown');
  config.githubReadiness = undefined;
  expect((await sense(config, 'example', 'lead-time')).sensors[0].data).toMatchObject({ source: null, tasks: [] });
});

it('keeps coordinator turns unknown without a reliable activity source', async () => {
  const config = configWithSensorThresholds('coordinator-turn-rate', { turnsPerHour: 0 });
  expect((await sense(config, 'example', 'coordinator-turn-rate')).sensors[0]).toMatchObject({ actNow: false, data: { turnsPerHour: null, source: null } });
});
