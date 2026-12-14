import { codexReply, message, nativeState } from '../fixtures/native-quota-fixture.js';
import { expect, it, vi } from 'vitest';
import { observeCodexAccount } from '../../src/capacity/codex-account.js';

it.each([null, 'next-page'])('observes the model catalog without a model turn or quota request (%s)', async nextCursor => {
  nativeState.reply = value => {
    if (value.method === 'model/list') message({ id: value.id, result: { data: [{ model: 'observed-model', hidden: false }], nextCursor } });
    else codexReply(value);
  };
  expect(await observeCodexAccount()).toEqual({
    status: 'confirmed', reason: 'profile_available', models: ['observed-model'], catalogComplete: nextCursor === null,
  });
  expect(nativeState.sent.map(value => value.method)).toEqual(['initialize', 'initialized', 'account/read', 'model/list']);
});

it('retains authenticated account evidence if the catalog times out', async () => {
  const result = observeCodexAccount();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await result).toEqual({
    status: 'confirmed', reason: 'profile_available', models: undefined, catalogComplete: false,
  });
  expect(nativeState.child.kill).toHaveBeenCalledOnce();
});

it.each([
  { input: 'missing', outcome: { status: 'missing', reason: 'provider_missing' } },
  { input: 'logout', outcome: { status: 'incompatible', reason: 'account_inaccessible' } },
  { input: 'timeout', outcome: { status: 'unknown', reason: 'profile_unverified' } },
])('reports $input before authentication is confirmed', async ({ input, outcome }) => {
  nativeState.reply = value => {
    if (input === 'missing') nativeState.child.emit('error', Object.assign(new Error('PRIVATE'), { code: 'ENOENT' }));
    else if (input === 'logout' && value.method === 'account/read') message({ id: value.id, result: { account: null } });
    else if (input !== 'timeout') codexReply(value);
  };
  const result = observeCodexAccount();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await result).toEqual(outcome);
});
