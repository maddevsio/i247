import { createSocket, exitSuccess, frame, native, projectedThread, reply, runtime, send, Socket, ticket } from '../fixtures/runtime/t3-transport.js';
import { digestProjection, digestTransport } from '../fixtures/runtime/t3-digest-transport.js';
import { afterEach, expect, it, vi } from 'vitest';
import { scheduleFixture, testSchedule } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { schedulerLockState } from '../../src/schedules/schedule-ownership.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { deliverT3Digest } from '../../src/runtime/t3-digest-delivery.js';

afterEach(() => vi.restoreAllMocks());

it('queues an owner digest to its existing thread through the foreground scheduler', async () => {
  const { config, directory, set } = scheduleFixture();
  digestTransport();
  config.scheduling!.threads.owner = 'owner/thread';
  config.scheduling!.schedules.quota.audience = ['owner'];
  set(5);
  const report = vi.fn(() => { process.emit('SIGTERM'); });
  try {
    await loopSchedules(config, 'example', report, 1);
    expect(schedulerLockState(config)).toBe('free');
    expect(report).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      _tag: 'Request', id: '1', tag: 'orchestration.dispatchCommand', headers: [],
      payload: {
        type: 'message.dispatch', commandId: asymmetric.any(String), messageId: asymmetric.any(String),
        threadId: 'owner/thread', text: asymmetric.stringContaining('load: value=5'), attachments: [],
        createdBy: 'user', creationSource: 'server', dispatchMode: { type: 'queue_after_active' },
      },
    }, expect.any(Socket));
    expect(native.mock.calls.map(([, args]) => args.slice(0, 7))).toEqual([
      ['auth', 'session', 'issue', '--scope', 'orchestration:read', '--scope', 'orchestration:operate'],
      ['auth', 'session', 'revoke', 'session-fixture', '--base-dir', expect.any(String)],
    ]);
    expect(createSocket.mock.calls[0][0].searchParams.get('wsTicket')).toBe(ticket);
    expect(Object.values(scheduleStore(config.root).read())[0]).toMatchObject({ failed: false });
    expect(Object.values(scheduleStore(config.root).read())[0]).not.toHaveProperty('dispatchUnconfirmed');
  } finally { directory.remove(); }
});

it('retains a lost acknowledgement across passes and sends a changed digest after reconnect', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  const scheduling = config.scheduling!;
  scheduling.threads.owner = 'owner-thread';
  scheduling.schedules = { 'owner-digest': { ...scheduling.schedules.quota, audience: ['owner'] } };
  digestTransport();
  send.mockImplementationOnce((_request, socket) => socket.dispatchEvent(new Event('close')));
  const pass = (time: number, sendOwnerNow = false) => runSchedules(config, 'example', false, { now: () => time, sendOwnerNow });
  try {
    await expect(pass(0)).rejects.toThrow('T3 delivery acknowledgement unavailable');
    expect(Object.values(scheduleStore(config.root).read())[0]).toMatchObject({ failed: true, dispatchUnconfirmed: true });
    await runtime('http://127.0.0.1:3884');
    expect((await pass(10000, true)).messages).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
    set(5);
    expect((await pass(20000)).messages).toMatchObject([{ status: 'sent', message: asymmetric.stringContaining('load: value=5') }]);
    expect(createSocket.mock.calls.map(([url]) => url.port)).toEqual(['3773', '3884']);
    const requests = send.mock.calls.map(([request]) => request as { payload: { commandId: string; messageId: string } });
    expect(requests[0].payload.commandId).not.toBe(requests[1].payload.commandId);
    expect(requests[0].payload.messageId).not.toBe(requests[1].payload.messageId);
  } finally { directory.remove(); }
});

function oneShot() {
  const { config } = testSchedule('changed');
  const schedule = config.scheduling!.schedules.quota;
  schedule.audience = ['supervisor'];
  schedule.timing = { kind: 'once', at: '2026-11-24T19:00:00.000Z' };
  const now = Date.parse(schedule.timing.at);
  digestTransport();
  return {
    pass: (offset = 0) => runSchedules(config, 'example', false, { now: () => now + offset }),
    receipt: () => Object.values(scheduleStore(config.root).read())[0],
  };
}

function authorizationExit(requestId: string) {
  return { _tag: 'Exit', requestId, exit: { _tag: 'Failure', cause: [
    { _tag: 'Fail', error: { _tag: 'EnvironmentAuthorizationError', message: ticket } },
  ] } };
}

it('retries a one-shot at its next due pass after a matching authorization denial', async () => {
  const { pass, receipt } = oneShot();
  const log = vi.spyOn(process.stderr, 'write');
  send.mockImplementationOnce((_request, socket) => frame(socket, JSON.stringify(authorizationExit('1'))));
  await expect(pass()).rejects.toThrow(/^Schedule supervisor\/thread-s: T3_AUTH_FAILED: T3 denied orchestration:operate permission$/);
  expect(receipt()).toMatchObject({ failed: true, dispatchUnconfirmed: false });
  expect(send).toHaveBeenCalledOnce();
  expect((await pass(10000)).messages).toMatchObject([{ status: 'sent' }]);
  expect(receipt()).toMatchObject({ failed: false });
  expect(receipt()).not.toHaveProperty('dispatchUnconfirmed');
  expect(log).not.toHaveBeenCalledWith(asymmetric.stringContaining('duplicates possible'));
  expect((await pass(20000)).messages).toEqual([]);
  expect(send).toHaveBeenCalledTimes(2);
});

it('keeps a one-shot pending when an unrelated denial precedes a malformed dispatch receipt', async () => {
  const { pass, receipt } = oneShot();
  send.mockImplementationOnce((_request, socket) => {
    frame(socket, JSON.stringify(authorizationExit('unrelated')));
    frame(socket, exitSuccess({ accepted: true }));
  });
  await expect(pass()).rejects.toThrow('outcome unknown');
  expect((await pass(10000)).messages).toEqual([]);
  expect(send).toHaveBeenCalledOnce();
  expect(receipt()).toMatchObject({ failed: true, dispatchUnconfirmed: true });
});

it.each(['archivedAt', 'deletedAt'])('does not open a dispatch socket when the bound recipient has %s', async field => {
  const { config } = testSchedule('changed');
  config.scheduling!.schedules.quota.audience = ['supervisor'];
  reply.thread = id => Response.json({ projection: digestProjection(id, { thread: {
    ...projectedThread(id), [field]: '2026-11-24T19:00:00.000Z',
  } }) });
  await expect(runSchedules(config, 'example')).rejects.toThrow('delivery failed');
  expect(createSocket).not.toHaveBeenCalled();
  expect(native).toHaveBeenCalledTimes(2);
  const [receipt] = Object.values(scheduleStore(config.root).read());
  expect(receipt).not.toHaveProperty('dispatchUnconfirmed');
});

const digest = { threadId: 'thread', scope: 'schedule', text: 'digest', steer: false, beforeDispatch: () => {}, onQueueOnly: () => {} };

it('requires a matching command acknowledgement and keeps server rejection details private', async () => {
  digestTransport();
  send.mockImplementationOnce((_request, socket) => frame(socket, JSON.stringify([
    { _tag: 'Exit', requestId: 'other', exit: { _tag: 'Success', value: { sequence: 1 } } },
    { _tag: 'Exit', requestId: '1', exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { _tag: 'CommandError', message: ticket } }] } },
  ])));
  await expect(deliverT3Digest(digest)).rejects.toThrow(/^T3_INCOMPATIBLE: T3 rejected the message dispatch or returned an invalid receipt$/);
  expect(send).toHaveBeenCalledOnce();
  expect(native).toHaveBeenCalledTimes(2);
});

it('does not submit a frame when persistence of the dispatch intent fails', async () => {
  digestTransport();
  await expect(deliverT3Digest({ ...digest, beforeDispatch: () => {
    throw new Error('schedule receipt could not be saved');
  } })).rejects.toThrow('schedule receipt could not be saved');
  expect(send).not.toHaveBeenCalled();
  expect(native).toHaveBeenCalledTimes(2);
});
