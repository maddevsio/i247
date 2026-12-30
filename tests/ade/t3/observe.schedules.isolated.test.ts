import { expect, it } from 'vitest';
import { chunk, descriptor, emptyQueue, emptySchedule, exitSuccess, frame, native, reply, requestedAt, root, send, session, threadId } from '../../fixtures/runtime/t3-transport.js';
import { observeT3ScheduleDestination, requireT3ScheduleDrained, writeT3Schedule } from '../../../src/ade/t3/observe.js';

import { withStartupFixture } from '../../fixtures/onboarding/startup.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { parseConfig } from '../../../src/config/config.js';
import { inspectT3Schedules, selectT3Schedule } from '../../../src/ade/t3/schedule-reconcile.js';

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
  await expect(observe()).resolves.toEqual({ environmentId: descriptor.environmentId, home: root, thread, ...emptySchedule, kind: 't3-schedules' });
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

it('reports an absent model on a verified portable recipient as unknown', async () => {
  reply.thread = () => Response.json({ projection: { thread: { ...thread, modelSelection: { instanceId: 'codex' } } } });
  await expect(observe()).rejects.toThrow('invalid schedule recipient projection');
  expect(send).not.toHaveBeenCalled();

  await withStartupFixture(async fixture => {
    const role = 'dispatcher';
    const config = parseConfig({ ...fixture.config, scheduling: { schedules: {
      tick: { backend: 'ade', owner: role, audience: [role], timing: { kind: 'interval', intervalSeconds: 300 },
        contents: { kind: 'prompt', prompt: 'Check the board.' } },
    } } }, fixture.root);
    registerBinding(config, role, threadId, 'Controlled T3 recipient');
    send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify(chunk(emptySchedule))))
      .mockImplementationOnce((_data, socket) => frame(socket, exitSuccess({ providers: [{
        instanceId: 'codex', driver: 'codex', enabled: true, installed: true, auth: { status: 'authenticated' },
        models: [{ slug: 'configured', capabilities: { optionDescriptors: [
          { id: 'reasoningEffort', type: 'select', options: [{ id: 'high' }] },
        ] } }],
      }] })));
    const [report] = await inspectT3Schedules(config, [selectT3Schedule(config, 'tick')]);
    expect(report).toMatchObject({ status: 'unknown' });
    expect(report.profile).toContainEqual({
      field: 'model', verdict: 'unknown', source: 'T3 bound thread model selection',
      next: 'Inspect the effective profile for the same target before applying the affected action.',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });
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

const retired = { id: 'old-timer', title: 'Old T3 task', prompt: 'Old prompt', projectId: 'project', threadId,
  threadMode: 'continue', enabled: false, schedule: { type: 'interval', everyMs: 60000 } };

function drain(task: object = retired, recipients = [threadId], environment = descriptor.environmentId) {
  send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify(chunk({ ...emptySchedule, tasks: [task] }))));
  return requireT3ScheduleDrained(retired.id, recipients, environment);
}

it.each(['queued', 'running', 'completed'])('rechecks a disabled T3 timer and its original thread with a %s run', async status => {
  reply.thread = () => Response.json({ ...emptyQueue, projection: { ...emptyQueue.projection,
    runs: [{ id: 'old-run', status, ordinal: 1, requestedAt }] } });
  const result = drain();
  if (status === 'completed') await expect(result).resolves.toBeUndefined();
  else await expect(result).rejects.toThrow('previously admitted T3 work');
});

it('holds a replacement when T3 retirement evidence is unavailable', async () => {
  await expect(drain({ ...retired, enabled: true })).rejects.toThrow('disabled T3 timer');
  await expect(drain({ ...retired, id: 'other' })).rejects.toThrow('disabled T3 timer');
  await expect(drain({ ...retired, threadMode: 'new_thread' })).rejects.toThrow('original continuation target');
  await expect(drain(retired, [])).rejects.toThrow('original continuation target');
  await expect(drain(retired, ['different-thread'])).rejects.toThrow('original continuation target');
  await expect(drain(retired, [threadId], 'another-environment')).rejects.toThrow('environment differs');
  reply.thread = () => Response.json({});
  await expect(drain()).rejects.toThrow('original T3 target run projection');
  reply.thread = () => Response.json({ ...emptyQueue, projection: { ...emptyQueue.projection, thread: { id: 'other' } } });
  await expect(drain()).rejects.toThrow('original T3 target run projection');
  await expect(requireT3ScheduleDrained('missing', [threadId])).rejects.toThrow('disabled T3 timer');
});

it('runs the final admission check after requesting a WebSocket ticket and before sending a write', async () => {
  let stopped = false;
  reply.ticket = () => {
    stopped = true;
    return Response.json({ ticket: 'test-ticket' });
  };
  await expect(writeT3Schedule(descriptor.environmentId, request, () => {
    if (stopped) throw new Error('STOP arrived while requesting the ticket');
  })).rejects.toThrow('STOP arrived while requesting the ticket');
  expect(send).not.toHaveBeenCalled();
});
