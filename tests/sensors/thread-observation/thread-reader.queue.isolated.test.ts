import { descriptor, emptyQueue, http, native, reply, requestedAt, sessionResult, threadId, threadPath } from '../../fixtures/runtime/t3-transport.js';
import { expect, it, vi } from 'vitest';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { renderSense, sense } from '../../../src/sensors/sense.js';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { snapshot } from './fixtures.js';

function configuredThread(activeRunId: string | null, pendingRequestCount: number) {
  const { config } = stateInstallation();
  const thread = { ...snapshot().runtime!.thread, threadId, activeRunId, pendingRequestCount };
  const command = ['/controlled/t3'];
  native.mockImplementation((_file, args, _options, callback) => {
    if (args[0] === 'thread') callback(null, JSON.stringify({ thread }));
    else sessionResult(args[2], callback);
  });
  config.scheduling = { command, threads: { coordinator: threadId }, schedules: {}, alias: 'test' };
  config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['coordinator'] }) };
  config.priorities = [{ name: 'interrupt', urgentMessages: true }, 'normal'];
  config.communication.intents.act = 'action';
  return config;
}

it('counts held queued runs and renders urgency guidance for the observed active turn', async () => {
  const config = configuredThread('active', 0);
  const runs = [
    { id: 'active', status: 'running', ordinal: 1, requestedAt },
    { id: 'held', status: 'queued', ordinal: 2, queueHeld: true, requestedAt },
    { id: 'next', status: 'queued', ordinal: 3, requestedAt },
  ];
  reply.thread = () => Response.json({ ...emptyQueue, projection: { ...emptyQueue.projection, runs } });
  const report = await sense(config, config.id, 'thread-observation');
  expect(http.mock.calls.map(([url]) => url.pathname)).toEqual(['/.well-known/t3/environment', threadPath]);
  expect(native.mock.calls.filter(([, args]) => args[0] !== 'thread').map(([, args]) => args[2])).toEqual(['issue', 'revoke']);
  expect(report.sensors[0].data).toMatchObject({ observation: { queue: {
    queuedCount: 2, visibleQueuedCount: 2, countFidelity: 'observed-total', source: 'T3 Orchestrator V2',
  } } });
  const brief = renderSense(report);
  expect(brief).toContain('QUEUE for routine messages');
  expect(brief).toContain('STEER only for action on urgent tasks (interrupt)');
  expect(brief).toContain('Choose the mode explicitly');
});

it.each([{ status: 200, count: 0 }, { status: 503, count: null }])(
  'keeps runtime requests separate from queue depth when HTTP returns $status',
  async ({ status, count }) => {
    const config = configuredThread('active', 2);
    config.sensors!['thread-observation'].threadObservation = { workerRoles: [], queueWarningAt: 5 };
    reply.thread = () => Response.json(emptyQueue, { status });
    const report = await sense(config, config.id, 'thread-observation');
    expect(report.sensors[0].data).toMatchObject({ observation: { queue: {
      queuedCount: count, runtime: { pendingRuntimeRequests: 2, execution: 'runtime-request-wait-unclassified' },
    } } });
    expect(renderSense(report)).toContain(`total=${count ?? 'unknown'}`);
    expect(renderSense(report)).toContain('QUEUE for this recipient');
    expect(renderSense(report)).not.toContain('may be handled late');
  },
);

it.each([{ freshnessMs: 0, count: 0, execution: 'active-run' }, { freshnessMs: 10, count: null, execution: null }])(
  'applies freshnessMs=$freshnessMs after delayed revocation', async ({ freshnessMs, count, execution }) => {
  const config = configuredThread('active', 0);
  config.sensors!['thread-observation'].threadObservation = { workerRoles: [], freshnessMs };
  vi.useFakeTimers().setSystemTime(new Date(requestedAt));
  native.mockImplementation((_file, args, _options, callback) => {
    if (args[0] === 'thread') callback(null, JSON.stringify({ thread: { ...snapshot().runtime!.thread, threadId, activeRunId: 'active' } }));
    else {
      if (args[2] === 'revoke') vi.setSystemTime(Date.now() + 35);
      sessionResult(args[2], callback);
    }
  });
  const report = await sense(config, config.id, 'thread-observation');
  expect(report.sensors[0].data).toMatchObject({ observation: { queue: {
    queuedCount: count, runtime: execution ? { execution, activeRunId: 'active' } : null,
  } } });
  expect(renderSense(report)).toContain(execution ? 'STEER only for action on urgent tasks (interrupt)' : 'QUEUE for this recipient');
});

it('retains CLI metadata when queue acquisition exhausts the deadline', async () => {
  const config = configuredThread('active', 0);
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
  http.mockResolvedValueOnce(Response.json(descriptor)).mockImplementationOnce(async () => {
    deadline.abort();
    throw deadline.signal.reason;
  });
  try {
    const workerDeadline = Date.now() + 2000;
    const report = await sense(config, config.id, 'thread-observation', undefined, { inline: true, queueDeadline: workerDeadline });
    expect(report.sensors[0].data).toMatchObject({ observation: { queue: {
      queuedCount: null, runtime: { execution: 'active-run' },
    } } });
    expect(native.mock.lastCall?.[1][2]).toBe('revoke');
    const revokeOptions = native.mock.lastCall?.[2] as { signal?: AbortSignal } | undefined;
    expect(revokeOptions?.signal).toBe(deadline.signal);
    expect(timeout.mock.calls[0][0]).toBeLessThanOrEqual(2000);
  } finally { timeout.mockRestore(); }
});

it('warns at five queued runs and clears after the recipient drains the queue', async () => {
  const config = configuredThread('active', 0);
  config.sensors!['thread-observation'].threadObservation = { workerRoles: [], queueWarningAt: 5 };
  for (const count of [4, 5, 0]) {
    const runs = Array.from({ length: count }, (_, index) => ({
      id: `queued-${index}`, status: 'queued', ordinal: index + 2, requestedAt,
    }));
    reply.thread = () => Response.json({ ...emptyQueue, projection: { ...emptyQueue.projection, runs } });
    const report = await sense(config, config.id, 'thread-observation');
    expect(report.sensors[0].actNow).not.toBe(true);
    const brief = renderSense(report);
    if (count > 0) expect(brief).toMatch(/oldest request age=\d+ms/);
    if (count === 5) {
      expect(brief).toContain('behind 5 pending messages and may be handled late');
      expect(brief).toContain('STEER only for action on urgent tasks (interrupt)');
    } else {
      expect(brief).not.toContain('may be handled late');
    }
  }
});

it('preserves a successful empty queue when a different subject reaches its deadline', async () => {
  const config = configuredThread(null, 0);
  config.sensors!['thread-observation'].audience.push('supervisor');
  config.scheduling!.threads.supervisor = 'slow';
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => deadline.signal);
  const read = native.getMockImplementation()!;
  native.mockImplementation((file, args, options, callback) => {
    if (args[0] === 'thread' && args[2] === 'slow') callback(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    else read(file, args, options, callback);
  });
  reply.thread = id => {
    if (id === 'slow') throw new Error('deadline elapsed');
    return Response.json(emptyQueue);
  };
  try {
    const report = await sense(config, config.id, 'thread-observation');
    expect(report.sensors[0].data).toMatchObject({ subjects: [
      { subjectRole: 'coordinator', observation: { queue: { queuedCount: 0 } } },
      { subjectRole: 'supervisor', observation: { queue: { queuedCount: null, runtime: null } } },
    ] });
  } finally { timeout.mockRestore(); }
});
