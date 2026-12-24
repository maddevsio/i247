import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseConfig } from '../../src/config/config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { expect, it, vi } from 'vitest';
import { frame, http, reply, send } from '../fixtures/runtime/t3-transport.js';
import { previewMessage } from '../../src/schedules/schedule-routing.js';
import { selectPreview, type SensorSchedule } from '../../src/schedules/schedule-preview-options.js';
import { digestProjection, digestTransport } from '../fixtures/runtime/t3-digest-transport.js';
import { scheduleInstallation, testSchedule } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { deliverT3Digest, previewT3Digest } from '../../src/ade/t3/digest-delivery.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';

const active = { id: 'active-run', status: 'running', ordinal: 1, providerThreadId: 'provider-thread' };
const unrelated = { id: 'other-pending', status: 'queued', ordinal: 3, userMessageId: 'unrelated-message' };

function deliveryFixture() {
  const { config, set } = testSchedule('changed');
  const schedule = config.scheduling!.schedules.quota;
  if (schedule.backend !== 'i247') throw new Error('Expected the fixture digest schedule');
  schedule.audience = ['supervisor'];
  digestTransport();
  const pass = (seconds: number, value: number) => {
    set(value);
    return runSchedules(config, 'example', false, { now: () => seconds * 1000 });
  };
  const observe = (snapshot: object, threadId?: string) => {
    reply.thread = id => Response.json({ projection: digestProjection(id, threadId === undefined || id === threadId ? snapshot : {}) });
  };
  return { config, schedule, pass, observe };
}

function ownerDeliveryFixture() {
  const fixture = deliveryFixture();
  const scheduling = fixture.config.scheduling!;
  scheduling.threads.owner = 'owner-thread';
  fixture.schedule.audience = ['owner'];
  scheduling.schedules = { 'owner-digest': fixture.schedule };
  return fixture;
}

function request(index: number) {
  return (send.mock.calls[index][0] as { payload: { type: string; threadId: string; messageId: string; text: string } }).payload;
}

function pending(message: { messageId: string; text: string }, status = 'queued') {
  return { runs: [active, { id: 'digest-run', status, ordinal: 2, userMessageId: message.messageId }, unrelated],
    messages: [{ id: message.messageId, text: message.text }] };
}

it('delivers a single auto digest to registered T3 and Orca recipients through their respective transports', async () => {
  const fixture = testSchedule('changed');
  const installation = scheduleInstallation();
  const config = parseConfig({ ...installation.config, sensors: fixture.config.sensors,
    scheduling: { ...fixture.config.scheduling, threads: {}, command: 'auto' } }, installation.temp.path);
  writeFileSync(join(config.root, 'load.json'), '{"value":2}');
  const cli = join(config.root, 'orca-ide');
  const calls = join(config.root, 'orca-ide-calls');
  const reply = JSON.stringify({ ok: true, result: { status: 'accepted', receipt: { requestId: 'request', orcaSessionId: 'chat' } } });
  writeFileSync(cli, `#!/bin/sh
printf '%s\n' "$1/$2/$3" >> "$0-calls"
printf '%s' '${reply}'
`, { mode: 0o700 });
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  registerBinding(config, 'supervisor', 'chat', 'Controlled Orca session', undefined, { backend: 'orca', sessionId: 'chat', surface: 'chat' });
  registerBinding(config, 'coordinator', 'thread-c', 'Controlled T3 thread');
  digestTransport();
  const result = await runSchedules(config, config.id, false, { now: () => Date.now() });
  expect(result.messages.map(message => message.threadId)).toEqual(['chat', 'thread-c']);
  expect(send).toHaveBeenCalledTimes(1);
  expect(request(0)).toHaveProperty('threadId', 'thread-c');
  expect(readFileSync(calls, 'utf8')).toBe('agent/send/chat\n');
});

it('edits only its pending run and queues a new digest after drain', async () => {
  const { pass, observe } = deliveryFixture();
  observe({ runs: [active, unrelated] });
  await pass(0, 1);
  expect(request(0)).toMatchObject({ type: 'message.dispatch', dispatchMode: { type: 'queue_after_active' } });
  const initial = request(0);
  observe(pending(initial), 'thread-s');
  await pass(10, 2);
  expect(request(1)).toMatchObject({ type: 'queued-run.edit', runId: 'digest-run', text: asymmetric.stringContaining('value=2') });

  observe(pending(initial, 'completed'));
  await pass(20, 3);
  expect(request(2)).toMatchObject({ type: 'message.dispatch', dispatchMode: { type: 'queue_after_active' } });
  expect(request(2).messageId).not.toBe(initial.messageId);
  expect(http.mock.calls.filter(([url]) => url.pathname.endsWith('/bounded'))).toHaveLength(3);
});

it('preserves an identical pending T3 digest after the local comparison receipt is lost', async () => {
  const { config, pass, observe } = deliveryFixture();
  await pass(0, 1);
  observe(pending(request(0)));
  scheduleStore(config.root).save({});

  expect((await pass(10, 1)).messages).toEqual([]);
  expect(send).toHaveBeenCalledOnce();
  expect(http.mock.calls.filter(([url]) => url.pathname.endsWith('/bounded'))).toHaveLength(2);
  expect(Object.values(scheduleStore(config.root).read())).toMatchObject([{ failed: false }]);
});

it.each(['starts before edit', 'loses edit acknowledgement', 'receives an unrelated rejection', 'receives a different run rejection',
  'gets an unclassified edit failure'])('keeps other schedules and recipients working when the pending run %s', async failure => {
  const { config, pass, observe, schedule } = deliveryFixture();
  await pass(0, 1);
  const initial = request(0);
  schedule.audience.push('coordinator');
  config.scheduling!.schedules.other = { ...schedule, audience: ['supervisor'] };
  observe(pending(initial), 'thread-s');
  const drained = failure === 'starts before edit';
  send.mockImplementationOnce((message, socket) => {
    if (failure === 'loses edit acknowledgement') socket.dispatchEvent(new Event('close'));
    else {
      const commandId = failure === 'receives an unrelated rejection' ? 'unrelated' : (message as { payload: { commandId: string } }).payload.commandId;
      const detail = failure === 'receives a different run rejection' ? 'Run other is not queued.' : 'Run digest-run is not queued.';
      const tag = failure === 'gets an unclassified edit failure' ? 'TransientError' : 'OrchestrationV2DispatchCommandError';
      frame(socket, JSON.stringify({ _tag: 'Exit', requestId: '1', exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: {
        _tag: tag, commandType: 'queued-run.edit', commandId, detail,
      } }] } }));
    }
  });
  await expect(pass(10, 2)).rejects.toThrow(drained ? 'no longer has the run queued' : 'outcome unknown');
  expect(send).toHaveBeenCalledTimes(4);
  expect(request(1)).toMatchObject({ type: 'queued-run.edit', runId: 'digest-run', threadId: 'thread-s' });
  expect(request(2)).toMatchObject({ type: 'message.dispatch', threadId: 'thread-c' });
  expect(request(3)).toMatchObject({ type: 'message.dispatch', threadId: 'thread-s', text: asymmetric.stringContaining(' · other') });

  if (!drained) {
    await pass(20, 2);
    expect(send).toHaveBeenCalledTimes(4);
  }
  observe(pending(initial, drained ? 'running' : 'queued'), 'thread-s');
  await pass(30, 5);
  expect(request(4).type).toBe(drained ? 'message.dispatch' : 'queued-run.edit');
});

it('escalates an explicit urgent result against the observed active run while an ordinary digest is pending', async () => {
  const { pass, observe, schedule } = deliveryFixture();
  schedule.steerWhen = 'urgent';
  observe({ runs: [active] });
  await pass(0, 1);
  expect(request(0)).toMatchObject({ dispatchMode: { type: 'queue_after_active' } });
  const snapshot = pending(request(0));
  observe({ ...snapshot, runs: [{ ...active, id: 'older-run', ordinal: 0, status: 'waiting' }, ...snapshot.runs] });
  send.mockImplementationOnce((_message, socket) => socket.dispatchEvent(new Event('close')));
  await expect(pass(10, 4)).rejects.toThrow('outcome unknown');
  expect(send).toHaveBeenCalledTimes(2);
  expect(request(1)).toMatchObject({ type: 'message.dispatch', dispatchMode: { type: 'steer_active', targetRunId: active.id } });
});

it.each([
  { supportsActiveSteering: false, supportsQueuedMessages: true, supportsInterrupt: false, supportsSteeringByInterruptRestart: false, fallback: true },
  { supportsActiveSteering: false, supportsQueuedMessages: false, supportsInterrupt: false, supportsSteeringByInterruptRestart: false, fallback: false },
  { supportsActiveSteering: false, supportsQueuedMessages: true, supportsInterrupt: true, supportsSteeringByInterruptRestart: true, fallback: false },
  { supportsActiveSteering: true, supportsQueuedMessages: true, supportsInterrupt: true, supportsSteeringByInterruptRestart: true, fallback: false },
])('uses observed T3 turn capabilities for explicit steer (queue fallback=$fallback)', async ({ fallback, ...turns }) => {
  const { pass, observe, schedule } = deliveryFixture();
  schedule.delivery = 'steer';
  const notice = vi.spyOn(process.stderr, 'write');
  observe({ runs: [active], providerThreads: [{ id: active.providerThreadId, providerSessionId: 'provider' }],
    providerSessions: [{ id: 'provider', capabilities: { turns } }] });
  try {
    const result = await pass(0, 2);
    const dispatchMode = fallback ? { type: 'queue_after_active' } : { type: 'steer_active', targetRunId: active.id };
    expect(request(0)).toMatchObject({ dispatchMode });
    expect(request(0).text.startsWith('URGENT: ')).toBe(fallback);
    expect(result.messages[0]?.message).toBe(request(0).text);
    expect(notice.mock.calls.filter(([line]) => String(line).includes('only supports queue'))).toHaveLength(fallback ? 1 : 0);
  } finally { notice.mockRestore(); }
});

it('edits the ordinary slot for a queue-only urgent fallback and leaves the identical fallback untouched', async () => {
  const { pass, observe, schedule, config } = ownerDeliveryFixture();
  schedule.steerWhen = 'urgent';
  const observeQueueOnly = (message: { messageId: string; text: string }) => observe({
    ...pending(message), providerThreads: [{ id: active.providerThreadId, providerSessionId: 'provider' }],
    providerSessions: [{ id: 'provider', capabilities: { turns: {
      supportsActiveSteering: false, supportsQueuedMessages: true, supportsInterrupt: true, supportsSteeringByInterruptRestart: false,
    } } }],
  });
  await pass(0, 1);
  const initial = request(0);
  observeQueueOnly(initial);
  const notice = vi.spyOn(process.stderr, 'write');
  try {
    await pass(10, 5);
    expect(request(1)).toMatchObject({ type: 'queued-run.edit', runId: 'digest-run', text: asymmetric.stringMatching(/^URGENT: /) });
    observeQueueOnly({ messageId: initial.messageId, text: request(1).text });
    const beforeDispatch = vi.fn();
    const proposal = {
      threadId: initial.threadId, scope: JSON.stringify([config.root, config.id, 'owner-digest']),
      text: request(1).text.slice('URGENT: '.length), steer: true, beforeDispatch,
    };
    await expect(previewT3Digest(proposal)).resolves.toBeUndefined();
    await expect(previewT3Digest({ ...proposal, text: 'updated digest' })).resolves.toBe('URGENT: updated digest');
    expect(beforeDispatch).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
    expect((await pass(20, 5)).messages).toEqual([]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(notice.mock.calls.filter(([line]) => String(line).includes('only supports queue'))).toHaveLength(1);
  } finally { notice.mockRestore(); }
});

it('queues when explicit steer has no active target', async () => {
  const { pass, observe, schedule } = deliveryFixture();
  schedule.delivery = 'steer';
  observe({ runs: [{ ...active, status: 'completed' }, unrelated] });
  await pass(0, 2);
  expect(request(0)).toMatchObject({ dispatchMode: { type: 'queue_after_active' } });
});

it('refuses to write when the projection has ambiguous ownership or lacks pending text', async () => {
  const { pass, observe } = deliveryFixture();
  await pass(0, 1);
  const initial = request(0);
  const snapshot = pending(initial);
  const input = { threadId: 'thread-s', scope: 'test', text: 'test', steer: false, beforeDispatch: vi.fn(), onQueueOnly: vi.fn() };
  reply.thread = id => Response.json({ projection: digestProjection(id, { runs: [{ ...active, status: 'unknown' }] }) });
  await expect(deliverT3Digest(input)).rejects.toThrow('invalid or mismatched thread projection');
  reply.thread = () => Response.json({ projection: digestProjection('wrong-thread') });
  await expect(deliverT3Digest(input)).rejects.toThrow('invalid or mismatched thread projection');
  observe({ ...snapshot, messages: [] });
  await expect(pass(10, 2)).rejects.toThrow('delivery failed');
  observe({ ...snapshot, runs: [...snapshot.runs, { ...snapshot.runs[1], id: 'second-pending' }] });
  await expect(pass(20, 3)).rejects.toThrow('delivery failed');
  expect(send).toHaveBeenCalledOnce();
});

it('uses the live queue plan for a read-only preview and suppresses identical pending text', async () => {
  const { pass, observe, config } = deliveryFixture();
  await pass(0, 1);
  const queued = request(0);
  observe(pending(queued));
  const beforeDispatch = vi.fn();
  const scope = JSON.stringify([config.root, config.id, 'quota']);
  const proposal = { threadId: queued.threadId, scope, text: queued.text, steer: false, beforeDispatch, onQueueOnly: vi.fn() };
  await expect(previewT3Digest(proposal)).resolves.toBeUndefined();
  await expect(previewT3Digest({ ...proposal, text: 'changed digest' })).resolves.toBe('changed digest');
  const preview = selectPreview(config, [['quota', config.scheduling!.schedules.quota as SensorSchedule]], { id: 'quota' }).preview;
  const route = { id: 'quota', role: 'supervisor', steer: false };
  const message = { role: route.role, threadId: queued.threadId, message: queued.text };
  await expect(previewMessage(config, route, message, undefined, preview)).resolves.toBeUndefined();
  expect(preview.audiences.at(-1)?.reason).toBe('digest already queued');
  await expect(previewMessage(config, route, { ...message, message: 'changed digest' }, undefined, preview))
    .resolves.toMatchObject({ message: 'changed digest' });
  expect(send).toHaveBeenCalledOnce();
  expect(beforeDispatch).not.toHaveBeenCalled();
});
