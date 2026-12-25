import { expect, it } from 'vitest';
import { descriptor, frame, native, reply, send, threadId } from '../../fixtures/runtime/t3-transport.js';
import { readT3ProviderUsage } from '../../../src/ade/t3/provider-usage.js';

it.each([
  ['EnvironmentAuthorizationError', 'T3 denied orchestration:read permission'],
  ['ProviderSnapshotError', 'T3 rejected server.getConfig'],
])('surfaces native provider snapshot refusal %s without disclosing the response', async (kind, reason) => {
  reply.thread = () => Response.json({ projection: { thread: { id: threadId } } });
  send.mockImplementationOnce((_data, socket) => frame(socket, JSON.stringify({
    _tag: 'Exit', requestId: '1', exit: { _tag: 'Failure', cause: [{ _tag: 'Fail', error: { _tag: kind, private: 'fixture-private' } }] },
  })));
  await expect(readT3ProviderUsage(threadId, descriptor.environmentId)).rejects.toThrow(reason);
  expect(native.mock.calls[0]?.[1]).toContain('orchestration:read');
  expect(send.mock.calls[0]?.[0]).toMatchObject({ tag: 'server.getConfig', payload: {} });
});
