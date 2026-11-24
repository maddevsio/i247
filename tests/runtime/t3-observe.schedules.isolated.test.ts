import { expect, it } from 'vitest';
import { descriptor, emptySchedule, frame, native, reply, requestedAt, send, session, threadId } from '../fixtures/runtime/t3-transport.js';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/runtime/t3-observe.js';

const thread = {
  id: threadId, projectId: 'observed-host-project', archivedAt: null, deletedAt: null,
  modelSelection: { instanceId: 'codex', model: 'actual-thread-model', options: { effort: 'high' } },
  runtimeMode: 'approval-required', interactionMode: 'default',
};
const request = { tag: 'scheduledTasks.setEnabled' as const, payload: { id: 'read-back-id', enabled: true } };
const observe = () => observeT3ScheduleDestination(threadId);
const write = () => writeT3Schedule(descriptor.environmentId, request);

it('reads the actual recipient project and execution settings with the schedule snapshot', async () => {
  reply.thread = () => Response.json({ projection: { thread } });
  await expect(observe()).resolves.toEqual({ environmentId: descriptor.environmentId, thread, ...emptySchedule, kind: 't3-schedules' });
  expect(native.mock.calls[0]?.[1]).toContain('orchestration:read');
});

it.each([
  [{ id: threadId }, 'INCOMPATIBLE'],
  [{ ...thread, id: 'foreign' }, 'INCOMPATIBLE'],
  [{ ...thread, archivedAt: requestedAt }, 'THREAD_NOT_FOUND'],
  [{ ...thread, deletedAt: requestedAt }, 'THREAD_NOT_FOUND'],
])('refuses an unusable native destination before proceeding to the schedule snapshot', async (invalid, code) => {
  reply.thread = () => Response.json({ projection: { thread: invalid } });
  await expect(observe()).rejects.toThrow('T3_' + code);
  expect(send).not.toHaveBeenCalled();
});

it('uses a scoped operate session only for the specific mutation and revokes it', async () => {
  const receipt = { task: { id: request.payload.id } };
  send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify([
    { _tag: 'Exit', requestId: 'other', exit: { _tag: 'Success', value: {} } },
    { _tag: 'Exit', requestId: '1', exit: { _tag: 'Success', value: receipt } },
  ])));
  await expect(write()).resolves.toEqual(receipt);
  expect(native.mock.calls[0]?.[1]).toContain('orchestration:operate');
  expect(native.mock.calls[1]?.[1].slice(0, 4)).toEqual(['auth', 'session', 'revoke', session.sessionId]);
  expect(send.mock.calls[0]?.[0]).toEqual({ _tag: 'Request', id: '1', ...request, headers: [] });
});

it('rejects a changed environment before requesting operate credentials', async () => {
  await expect(writeT3Schedule('different-env', request)).rejects.toThrow('T3 environment changed before apply');
  expect(native).not.toHaveBeenCalled();
});

it.each([
  ['EnvironmentAuthorizationError', 'T3_AUTH_FAILED: T3 denied orchestration:operate permission'],
  ['ScheduledTaskError', 'T3_INCOMPATIBLE: T3 rejected the schedule write'],
])('does not leak RPC failure details for %s', async (tag, message) => {
  send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify({
    _tag: 'Exit', requestId: '1', exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { _tag: tag, message: session.token } }] },
  })));
  await expect(write()).rejects.toThrow(message);
  expect(native).toHaveBeenCalledTimes(2);
});

it('rejects a write response with no receipt value', async () => {
  send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify({
    _tag: 'Exit', requestId: '1', exit: { _tag: 'Success' },
  })));
  await expect(write()).rejects.toThrow('invalid receipt');
});

it('surfaces read permission refusals from the subscription', async () => {
  reply.thread = () => Response.json({ projection: { thread } });
  send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify({
    _tag: 'Exit', requestId: '1', exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { _tag: 'EnvironmentAuthorizationError' } }] },
  })));
  await expect(observe()).rejects.toThrow('T3 denied orchestration:read permission');
});
