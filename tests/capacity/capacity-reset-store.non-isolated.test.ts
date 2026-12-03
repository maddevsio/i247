import * as test from 'vitest';
import * as store from '../../src/capacity/capacity-reset-store.js';
import { throttleBucket, throttleNow } from '../fixtures/throttle-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as fs from 'node:fs';
import * as paths from 'node:path';

let directory: ReturnType<typeof temporaryDirectory>;
test.beforeEach(() => { directory = temporaryDirectory('reset-store-'); test.vi.stubEnv('XDG_CACHE_HOME', directory.path); test.vi.spyOn(Date, 'now').mockReturnValue(throttleNow); });
test.afterEach(() => { test.vi.restoreAllMocks(); test.vi.unstubAllEnvs(); directory.remove(); });

test.it('serializes await boundaries, persists independent provider records, and fails closed on corruption', async () => {
  await store.withResetStore('codex', async (state, save) => {
    test.expect(state.attempts).toEqual([]); save();
    await test.expect(store.withResetStore('codex', async () => {})).rejects.toThrow('busy');
    await store.withResetStore('claude', async () => {});
  });
  fs.writeFileSync(paths.join(directory.path, 'i247/quota-resets/codex.json'), '{bad');
  await test.expect(store.withResetStore('codex', async () => {})).rejects.toThrow('invalid');
});

test.it('limits reset plans to account-bound unused windows and leaves other remedies unchanged', async () => {
  const bucket = throttleBucket();
  bucket.remedy = { order: ['reset', 'narrow'], resets: 3, keep: 1, usable: true, credits: false };
  test.expect(store.limitResetPlans([bucket])).toEqual([]); test.expect(bucket.remedy.usable).toBe(false);
  bucket.binding = 'codex:' + store.resetAccount('codex', 'account'); bucket.remedy.usable = true;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(true);
  await store.withResetStore('codex', async (state, save) => {
    state.attempts.push({ key: 'crossing', window: bucket.key + '/' + bucket.reset, account: bucket.binding!.slice(6),
      id: 'stable', state: 'reset', remaining: 3, recovered: false }); save();
  });
  test.expect(store.limitResetPlans([bucket, { ...bucket }])).toEqual([{ provider: 'codex', outcome: 'reset' }]); test.expect(bucket.remedy.usable).toBe(false);
  delete bucket.binding; bucket.remedy.usable = true;
  test.expect(store.limitResetPlans([bucket])).toEqual([]); test.expect(bucket.remedy.usable).toBe(false);
  bucket.binding = 'codex:' + 'a'.repeat(64); bucket.remedy.usable = true;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(true);
  delete bucket.remedy; store.limitResetPlans([bucket]);
});

test.it('supports the default cache path without exposing credentials', async () => {
  test.vi.stubEnv('XDG_CACHE_HOME', ''); test.vi.stubEnv('HOME', directory.path);
  await store.withResetStore('codex', async (state, save) => { save(); test.expect(state.attempts).toEqual([]); });
  test.vi.unstubAllEnvs();
});

test.it('uses a confirmed credential alias without attributing operations to an unbound account', async () => {
  const bucket = throttleBucket(30); bucket.key = 'claude/300'; bucket.binding = 'claude:credential';
  bucket.remedy = { max: 2, order: ['reset', 'narrow'], resets: 3, keep: 1, usable: true, credits: false };
  await store.withResetStore('claude', async (state, save) => {
    state.attempts.push({ key: 'crossing', window: bucket.key + '/' + bucket.reset, account: 'organisation-binding', binding: 'credential',
      id: 'first', state: 'pending', remaining: 3, recovered: false }); save();
  });
  test.expect(store.limitResetPlans([bucket])).toEqual([{ provider: 'claude', outcome: 'pending' }]);
  test.expect(bucket.remedy.usable).toBe(false);
  delete bucket.binding;
  test.expect(store.limitResetPlans([bucket])).toEqual([]);
});

test.it('requires complete recovery and keeps active budgets across reset-time changes', async () => {
  const bucket = throttleBucket(4);
  bucket.remedy = { order: ['reset', 'narrow'], max: 1, resets: 3, keep: 1, usable: true, credits: false };
  await recordReset(bucket);
  bucket.fresh = false; store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(false);
  bucket.fresh = true; bucket.complete = false; store.limitResetPlans([bucket]);
  bucket.complete = true; bucket.remaining = null; store.limitResetPlans([bucket]);
  bucket.remaining = 4;
  bucket.reset = new Date(throttleNow + 7200000).toISOString();
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(false);
  bucket.remaining = 30; bucket.remedy.usable = true;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(false);
  bucket.remedy.max = 2; bucket.remedy.usable = true;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(true);
  test.vi.mocked(Date.now).mockReturnValue(throttleNow + 7200000);
  bucket.reset = new Date(throttleNow + 10800000).toISOString(); bucket.observedAt = new Date(Date.now()).toISOString();
  bucket.remedy.max = 1; bucket.remedy.usable = true;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(true);
});

async function recordReset(bucket: ReturnType<typeof throttleBucket>, outcome: 'reset' | 'nothingToReset' = 'reset') {
  const account = store.resetAccount('codex', 'account'); bucket.binding = 'codex:' + account;
  await store.withResetStore('codex', async (state, save) => {
    state.attempts.push({ key: 'crossing', window: bucket.key + '/' + bucket.reset, account,
      id: 'first', state: outcome, remaining: 3, recovered: false }); save();
  });
}

test.it('does not charge a definitive refusal against a recovered crossing window', async () => {
  const bucket = throttleBucket(1);
  bucket.remedy = { order: ['reset', 'narrow'], max: 1, resets: 3, keep: 1, usable: true, credits: false };
  await recordReset(bucket, 'nothingToReset');
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(false);
  bucket.remaining = 30; bucket.remedy.usable = true;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(true);
  bucket.remaining = 1;
  store.limitResetPlans([bucket]); test.expect(bucket.remedy.usable).toBe(true);
});
