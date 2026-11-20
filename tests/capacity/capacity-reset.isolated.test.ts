import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import * as check from 'vitest';
import * as files from 'node:fs';
import * as boundary from '../fixtures/native-quota-fixture.js';
import * as fixture from '../fixtures/reset-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as owner from '../../src/capacity/capacity-reset.js';
import * as paths from 'node:path';

let raw: Record<string, unknown>;
let outcome: unknown;
let beforeWrite: () => void;
const consume = (retry = false) => fixture.consumeReset('codex', retry);
const writes = () => boundary.nativeState.sent.filter(message => message.method === 'account/rateLimitResetCredit/consume');

check.beforeEach(() => {
  raw = { rateLimits: { primary: { ...boundary.window, usedPercent: 99 } }, rateLimitResetCredits: { availableCount: 3 } };
  outcome = { outcome: 'reset' }; beforeWrite = () => {};
  boundary.nativeState.reply = value => {
    if (value.method === 'account/rateLimits/read') boundary.message({ id: 2, result: raw });
    else if (value.method === 'account/rateLimitResetCredit/consume') { beforeWrite(); boundary.message({ id: 4, result: outcome }); }
    else boundary.codexReply(value);
  };
});

check.it('persists before consuming once, survives restart and reports sanitized remaining resets', async () => {
  beforeWrite = () => {
    const directory = paths.join(boundary.nativeState.directory, 'cache', 'i247', 'quota-resets');
    const file = files.readdirSync(directory).find(name => name.endsWith('.json'))!;
    check.expect(files.readFileSync(paths.join(directory, file), 'utf8')).toContain('pending');
  };
  check.expect(await assertBudget('explicit quota reset without GitHub calls', () => consume())).toMatchObject({ outcome: 'reset', remainingBankedResets: 2 });
  await check.expect(consume()).rejects.toThrow('No usable reset');
  check.expect(writes()).toHaveLength(1);
});

check.it.each(['nothingToReset', 'noCredit', 'alreadyRedeemed'])('records provider outcome %s without fabricating a balance', async outcomeName => {
  outcome = { outcome: outcomeName };
  check.expect(await consume()).toMatchObject({ outcome: outcomeName, remainingBankedResets: null });
  await check.expect(consume()).rejects.toThrow('No usable reset');
});

check.it('retries unknown effects explicitly with the same key, and excludes concurrent writers', async () => {
  let concurrent: Promise<unknown>;
  beforeWrite = () => { concurrent = consume().catch((error: unknown) => error); };
  outcome = {};
  await check.expect(consume()).rejects.toThrow('outcome unknown');
  check.expect(String(await concurrent!)).toContain('Reset writer busy');
  await check.expect(consume()).rejects.toThrow('retry explicitly');
  outcome = { outcome: 'alreadyRedeemed' };
  await consume(true);
  check.expect(writes()).toHaveLength(2);
  check.expect(writes()[0].params).toEqual(writes()[1].params);
});

check.it.each([0, 1, null])('never consumes at the reserve or with unknown resets %s', async availableCount => {
  raw.rateLimitResetCredits = { availableCount };
  await check.expect(consume()).rejects.toThrow('No usable reset'); check.expect(writes()).toEqual([]);
});

check.it('refuses missing, expired, recovered, incomplete or unconfigured quota windows', async () => {
  for (const primary of [{ ...boundary.window }, { ...boundary.window, resetsAt: 1, usedPercent: 99 },
    { usedPercent: 99, windowDurationMins: 300 }, { ...boundary.window, windowDurationMins: 60, usedPercent: 99 }]) {
    raw.rateLimits = { primary };
    await check.expect(consume()).rejects.toThrow('No usable reset');
  }
  check.expect(writes()).toEqual([]);
});

check.it('enforces trusted identity and configured policy before starting a provider process', async () => {
  const config = fixture.resetConfig();
  await check.expect(owner.consumeCapacityReset(config, { role: 'implementer', sessionId: 'x' }, 'codex')).rejects.toThrow('Forbidden');
  await check.expect(owner.consumeCapacityReset(config, { role: 'supervisor', sessionId: 'x' }, 'codex')).rejects.toThrow('Forbidden: capacity.reset');
  await check.expect(owner.consumeCapacityReset(config, fixture.resetCoordinator, 'kimi')).rejects.toThrow('display-only');
  delete config.capacity.throttle!.providers.codex;
  await check.expect(owner.consumeCapacityReset(config, fixture.resetCoordinator, 'codex')).rejects.toThrow('Configured');
  delete config.capacity.throttle;
  await check.expect(owner.consumeCapacityReset(config, fixture.resetCoordinator, 'codex')).rejects.toThrow('Configured');
  check.expect(boundary.nativeState.sent).toEqual([]);
});

check.it('refuses failed reads and leaves failed writes pending for explicit retry', async () => {
  boundary.nativeState.reply = value => value.method === 'account/rateLimits/read' ? boundary.message({ id: 2, error: { code: 429 } }) : boundary.codexReply(value);
  await check.expect(consume()).rejects.toThrow('execution failed');
  boundary.nativeState.reply = value => {
    if (value.method === 'account/rateLimitResetCredit/consume') return boundary.message({ id: 4, error: { code: 429, message: 'PRIVATE' } });
    if (value.method === 'account/rateLimits/read') return boundary.message({ id: 2, result: raw });
    return boundary.codexReply(value);
  };
  await check.expect(consume()).rejects.toThrow('execution failed');
  await check.expect(consume()).rejects.toThrow('retry explicitly');
});

check.it('does not create another crossing when a reset horizon changes while quota stays low', async () => {
  await consume();
  const pool = raw.rateLimits as { primary: { resetsAt: number } };
  pool.primary.resetsAt += 3600;
  await check.expect(consume()).rejects.toThrow('No usable reset');
  pool.primary.resetsAt -= 7200;
  await check.expect(consume()).rejects.toThrow('No usable reset');
  check.expect(writes()).toHaveLength(1);
});

check.it('reports a non-Error preparation failure without sending a reset request', async () => {
  const config = fixture.resetConfig();
  const cause = { reason: 'invalid local policy' };
  Object.defineProperty(config.policy, 'capacityFreshMs', { get() { return throwExternalFailure(cause); } });
  await check.expect(owner.consumeCapacityReset(config, fixture.resetCoordinator, 'codex')).rejects.toMatchObject({
    message: 'Reset preparation failed', cause,
  });
  check.expect(writes()).toEqual([]);
});
