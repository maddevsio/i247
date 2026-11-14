import recorded from '../fixtures/sensors/startup-recorded.json' with { type: 'json' };
import { expect, it } from 'vitest';
import { startupFriction } from '../../src/sensors/startup-friction.js';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/sensors/sensor-config.js';
import { sense } from '../../src/sensors/sense.js';
import { renderSensorAlerts, sensorAlerts } from '../../src/sensors/sensor-alerts.js';

const since = '2026-11-14T15:20:00Z';
const until = '2026-11-14T15:45:00Z';
const question = { position: 2, recipient: 'coordinator', kind: 'question', text: 'Please bind my assignment.' };
const agent = { threadId: 'worker', launchedAt: since, source: 'recorded-thread:worker',
  firstOutput: { position: 5, at: '2026-11-14T15:30:00Z', kind: 'push' },
  messages: [question, question, { ...question, position: 6 }, { ...question, recipient: 'owner' }, { ...question, kind: 'other' }],
  receipts: [{ sessionId: 'worker', startedAt: since, exit: 2 }, { sessionId: 'worker', startedAt: since, exit: 0 },
    { sessionId: 'worker', startedAt: until, exit: 2 }, { sessionId: 'other', startedAt: since, exit: 2 },
    { sessionId: 'worker', startedAt: '2026-11-14T15:19:00Z', exit: 2 }, { sessionId: 'worker', startedAt: since, exit: null }] };
const snapshot = { since, until, coordinator: 'coordinator', agents: [agent] };

it('counts requests before first output and groups exact text by distinct agent', () => {
  const report = startupFriction({ ...snapshot, agents: [agent,
    { ...agent, threadId: 'second', firstOutput: { ...agent.firstOutput, kind: 'decision' }, messages: [{ ...question, kind: 'request' }] },
    { ...agent, threadId: 'outside', launchedAt: until }, { ...agent, launchedAt: '2026-11-14T15:19:00Z' }] });
  expect(report.maxQuestions).toBe(2);
  expect(report.agents).toHaveLength(2);
  expect(report.agents[0]).toMatchObject({ questionCount: 2, failedCommandCount: 1, firstOutput: { kind: 'push' } });
  expect(report.groups).toEqual([{ text: question.text, agents: 2, threadIds: ['worker', 'second'] }]);
});

it('preserves unknown sources, empty periods and unfinished startup observations', () => {
  expect(startupFriction()).toMatchObject({ maxQuestions: null, reason: expect.stringContaining('lack sender identity and timestamps') });
  expect(startupFriction({ ...snapshot, agents: [] })).toMatchObject({ agents: [], maxQuestions: null });
  expect(startupFriction({ ...snapshot, agents: [{ ...agent, messages: null, receipts: null }] }).agents[0])
    .toMatchObject({ questions: null, questionCount: null, failedCommands: null, failedCommandCount: null });
  expect(startupFriction({ ...snapshot, agents: [{ ...agent, firstOutput: null }] }).agents[0])
    .toMatchObject({ questionCount: 3, failedCommandCount: 1 });
  expect(startupFriction({ ...snapshot, agents: [{ ...agent, messages: [], receipts: [] }] })).toMatchObject({ maxQuestions: 0, groups: [] });
  expect(() => startupFriction({})).toThrow();
  expect(() => startupFriction({ ...snapshot, since: until })).toThrow('since before until');
});

it('uses existing argv sensors and supervisor thresholds without a polling loop', async () => {
  const config = configuration();
  config.projects.example.sensors = { 'startup-friction': sensorConfigSchema.parse({
    command: [process.execPath, '--input-type=module', '-e',
      "import {startupFriction} from './dist/sensors/startup-friction.js'; console.log(JSON.stringify(startupFriction(JSON.parse(process.argv[1]))))", JSON.stringify(snapshot)],
    audience: ['supervisor'], thresholds: [{ path: 'maxQuestions', above: 1 }],
  }) };
  const report = await sense(config, 'example', 'startup-friction', 'supervisor');
  expect(report.sensors[0]).toMatchObject({ actNow: true, data: { groups: [{ text: question.text, agents: 1 }] } });
  const alerts = await sensorAlerts(config, 'example', 'supervisor');
  expect(alerts).toMatchObject([{ id: 'startup-friction', data: { groups: [{ text: question.text, agents: 1 }] }, thresholds: [{ path: 'maxQuestions', above: 1, value: 2 }] }]);
  expect(renderSensorAlerts(alerts)).toContain(question.text);
});

it('reports the recorded scope and source-evidence requests from implementer-451', () => {
  const report = startupFriction(recorded);
  expect(report.maxQuestions).toBe(2);
  expect(report.agents[0]).toMatchObject({ questionCount: 2, failedCommandCount: null });
  expect(report.groups.map(group => group.text)).toEqual([
    expect.stringContaining('please confirm live evidence scope'),
    expect.stringContaining('Please advise minimal source evidence available'),
  ]);
});
