import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import * as test from 'vitest';
import * as boundary from '../fixtures/native-quota-fixture.js';
import * as https from 'node:https';
import * as files from 'node:fs';
import * as events from 'node:events';
import * as fixture from '../fixtures/reset-fixture.js';
import * as paths from 'node:path';

let organisation: string;
let response: unknown;
let status: number;
let sent: string[];
let transport: (request: events.EventEmitter) => unknown;
let usage: Record<string, unknown>;
const consume = (retry = false) => fixture.consumeReset('claude', retry);

test.beforeEach(() => {
  organisation = randomUUID();
  files.writeFileSync(paths.join(boundary.nativeState.directory, '.claude.json'), JSON.stringify({ oauthAccount: { organizationUuid: organisation } }));
  usage = { five_hour: { utilization: 99, resets_at: boundary.reset }, cedar_ember: { eligible: true, next_grant_id: 'gift_1',
    grants: [{ id: 'gift_1', resets_left: 3, usable_now: true, paused: false, clears: ['seven_day', 'five_hour'], starts_at: null, ends_at: null }] } };
  boundary.nativeState.httpReply.body = JSON.stringify(usage);
  response = { result: 'reset', resets_left: 2, cleared: ['seven_day'] }; status = 200; sent = []; transport = () => {};
  test.vi.spyOn(https, 'request').mockImplementation((...args: unknown[]) => {
    const callback = args[2] as (value: unknown) => void;
    const outgoing = Object.assign(new events.EventEmitter(), { end: (body: string) => {
      sent.push(body);
      queueMicrotask(() => {
        if (transport(outgoing) === false) return;
        const incoming = Object.assign(new events.EventEmitter(), { statusCode: status });
        callback(incoming);
        incoming.emit('data', Buffer.from(typeof response === 'string' ? response : JSON.stringify(response)));
        incoming.emit('end'); outgoing.emit('close');
      });
    }, destroy: () => { outgoing.emit('error', new Error(`${boundary.nativeState.accessToken} ${organisation}`)); outgoing.emit('close'); } });
    return outgoing as unknown as ReturnType<typeof https.request>;
  });
});

test.it('uses the internal contract with a stable crossing key and redacts output', async () => {
  const result = await consume();
  test.expect(result).toMatchObject({ outcome: 'reset', remainingBankedResets: 2 });
  const request: unknown = JSON.parse(sent[0]);
  test.expect(request).toMatchObject({ program: 'cedar_ember', grant_id: 'gift_1' });
  test.expect(request).toHaveProperty('request_id', test.expect.stringMatching(/^[A-Za-z0-9_-]{1,64}$/));
  const again = await consume(); test.expect(again).toMatchObject({ fallback: 'narrow' });
  test.expect(sent).toHaveLength(1);
  test.expect(JSON.stringify([result, again])).not.toMatch(new RegExp(`${boundary.nativeState.accessToken}|${organisation}`));
  test.expect(boundary.nativeState.get.mock.calls[0][0]).toContain('?cedar_ember=1&skip_spend=1');
});

test.it.each([{}, { result: 'future' }, 'unknown-field', { result: 'reset', resets_left: -1 }, '{broken'])('falls back on unrecognized responses %j and retries with the same key', async value => {
  const privateField = randomUUID();
  response = value === 'unknown-field' ? { result: 'reset', secret: privateField } : value;
  const result = await consume();
  test.expect(result).toMatchObject({ outcome: 'unknown', fallback: 'narrow' });
  test.expect(JSON.stringify(result)).not.toContain(privateField);
  test.expect(await consume()).toMatchObject({ fallback: 'narrow' });
  response = { result: 'already_used' };
  test.expect(await consume(true)).toMatchObject({ outcome: 'alreadyRedeemed', remainingBankedResets: null });
  test.expect(resetRequest.parse(JSON.parse(sent[0])).request_id).toBe(resetRequest.parse(JSON.parse(sent[1])).request_id);
});

test.it.each(['not_limited', 'cooldown', 'ineligible', 'unavailable'])('recognizes refusal %s without reporting a spend', async result => {
  response = { result }; test.expect(await consume()).toMatchObject({ outcome: 'nothingToReset', remainingBankedResets: null });
});

test.it.each([401, 403, 429, 500])('keeps HTTP %s errors sanitized and applies fallback', async value => {
  status = value;
  const result = await consume();
  test.expect(result).toMatchObject({ fallback: 'narrow' });
  test.expect(JSON.stringify(result)).not.toMatch(new RegExp(`${boundary.nativeState.accessToken}|${organisation}`));
});

test.it('refuses expired credentials and ineligible or unavailable grants', async () => {
  for (const cedar_ember of [{ eligible: false, grants: [], next_grant_id: null }, { eligible: true, grants: [], next_grant_id: 'missing' }]) {
    boundary.nativeState.httpReply.body = JSON.stringify({ ...usage, cedar_ember });
    test.expect(await consume()).toMatchObject({ fallback: 'narrow' });
  }
  boundary.credential(boundary.nativeState.accessToken, boundary.now);
  test.expect(await consume()).toMatchObject({ fallback: 'narrow' }); test.expect(sent).toEqual([]);
});

test.it.each(['token', 'organisation'])('fences %s changes after observation', async kind => {
  boundary.nativeState.httpReply.beforeResponse = () => {
    if (kind === 'token') boundary.credential(randomUUID());
    else files.writeFileSync(paths.join(boundary.nativeState.directory, '.claude.json'), JSON.stringify({ oauthAccount: { organizationUuid: '00000000-0000-4000-8000-000000000002' } }));
  };
  test.expect(await consume()).toMatchObject({ fallback: 'narrow' }); test.expect(sent).toEqual([]);
});

test.it('bounds network failures, excessive output and timeout without leaking transport errors', async () => {
  transport = outgoing => outgoing.emit('error', new Error(`${boundary.nativeState.accessToken} ${organisation}`));
  test.expect(await consume()).toMatchObject({ fallback: 'narrow' });
  response = 'x'.repeat(65537); transport = () => {};
  test.expect(await consume(true)).toMatchObject({ fallback: 'narrow' });
});

test.it.each([
  { starts_at: '2099-01-01T00:00:00Z' }, { ends_at: '2020-01-01T00:00:00Z' },
  { paused: true }, { resets_left: 0 }, { usable_now: false }, { clears: ['five_hour'] },
])('keeps unavailable grant %j from closing the weekly window', async fields => {
  const block = usage.cedar_ember as { grants: object[] };
  block.grants[0] = { ...block.grants[0], ...fields };
  usage.five_hour = undefined;
  usage.seven_day = { utilization: 99, resets_at: boundary.reset };
  boundary.nativeState.httpReply.body = JSON.stringify(usage);
  const weekly = fixture.resetConfig('claude');
  weekly.capacity.throttle!.providers.claude!.windows[0].windowMinutes = 10080;
  const result = await import('../../src/capacity/reset.js').then(owner => owner.consumeCapacityReset(weekly, fixture.resetCoordinator, 'claude'));
  test.expect(result).toMatchObject({ fallback: 'narrow' }); test.expect(sent).toEqual([]);
});

test.it('retains the pending request across token rotation for the same organisation', async () => {
  response = {};
  test.expect(await consume()).toMatchObject({ fallback: 'narrow' });
  boundary.credential(randomUUID()); response = { result: 'already_used' };
  test.expect(await consume(true)).toMatchObject({ outcome: 'alreadyRedeemed' });
  test.expect(resetRequest.parse(JSON.parse(sent[0])).request_id).toBe(resetRequest.parse(JSON.parse(sent[1])).request_id);
});


test.it('bounds a stalled reset request at the configured timeout', async () => {
  transport = () => false;
  const pending = consume();
  await test.vi.advanceTimersByTimeAsync(25000);
  test.expect(await pending).toMatchObject({ fallback: 'narrow' });
});

test.it('replays the saved pair when another grant becomes next', async () => {
  const original = await saveUncertainPair();
  const block = usage.cedar_ember as { grants: { id: string }[]; next_grant_id: string };
  block.grants[0].id = 'other'; block.next_grant_id = 'other';
  boundary.nativeState.httpReply.body = JSON.stringify(usage); response = { result: 'already_used' };
  await replaySavedPair(original);
});

test.it.each(['exhausted', 'removed', 'removed-eligible'])('replays an uncertain saved grant after it is %s', async kind => {
  const original = await saveUncertainPair();
  const block = usage.cedar_ember as { eligible: boolean; grants: { resets_left: number }[]; next_grant_id: string | null };
  block.eligible = kind === 'removed-eligible'; block.next_grant_id = null;
  usage.five_hour = { utilization: 0, resets_at: new Date(boundary.now + 10800000).toISOString() };
  if (kind.startsWith('removed')) block.grants = []; else block.grants[0].resets_left = 0;
  boundary.nativeState.httpReply.body = JSON.stringify(usage); response = { result: 'already_used', resets_left: 0 };
  test.expect(await consume(true)).toMatchObject({ outcome: 'alreadyRedeemed', remainingBankedResets: null });
  test.expect(JSON.parse(sent[1])).toEqual(original);
  test.expect(await consume(true)).toMatchObject({ fallback: 'narrow' }); test.expect(sent).toHaveLength(2);
});

test.it('checks active grant intervals and reports total remaining across grants', async () => {
  const block = usage.cedar_ember as { grants: object[] };
  block.grants[0] = { ...block.grants[0], starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z' };
  block.grants.push({ ...block.grants[0], id: 'later_gift', resets_left: 2 });
  boundary.nativeState.httpReply.body = JSON.stringify(usage);
  test.expect(await consume()).toMatchObject({ remainingBankedResets: 4 });
});

test.it.each([undefined, 'relative'])('uses default credential paths for configuration %s', async directory => {
  files.mkdirSync(paths.join(boundary.nativeState.directory, '.claude'));
  files.copyFileSync(boundary.nativeState.credentialPath, paths.join(boundary.nativeState.directory, '.claude', '.credentials.json'));
  test.vi.stubEnv('CLAUDE_CONFIG_DIR', directory);
  test.expect(await consume()).toMatchObject({ outcome: 'reset' });
});

test.it('does not persist an unselectable fresh grant as an uncertain attempt', async () => {
  const block = usage.cedar_ember as { eligible: boolean };
  block.eligible = false; boundary.nativeState.httpReply.body = JSON.stringify(usage);
  test.expect(await consume()).toMatchObject({ fallback: 'narrow' }); test.expect(sent).toEqual([]);
  block.eligible = true; boundary.nativeState.httpReply.body = JSON.stringify(usage);
  test.expect(await consume()).toMatchObject({ outcome: 'reset' }); test.expect(sent).toHaveLength(1);
});

test.it('never replaces an uncertain saved pair after the organisation changes', async () => {
  const original = await saveUncertainPair();
  const accountPath = paths.join(boundary.nativeState.directory, '.claude.json');
  files.writeFileSync(accountPath, JSON.stringify({ oauthAccount: { organizationUuid: '00000000-0000-4000-8000-000000000002' } }));
  test.expect(await consume(true)).toMatchObject({ fallback: 'narrow' }); test.expect(sent).toHaveLength(1);
  files.writeFileSync(accountPath, JSON.stringify({ oauthAccount: { organizationUuid: organisation } })); response = { result: 'already_used' };
  await replaySavedPair(original);
});

async function saveUncertainPair(): Promise<unknown> {
  response = {};
  await consume();
  return JSON.parse(sent[0]) as unknown;
}

async function replaySavedPair(original: unknown) {
  const result = await consume(true);
  test.expect(result).toMatchObject({ outcome: 'alreadyRedeemed' });
  test.expect(JSON.parse(sent.at(-1)!)).toEqual(original);
  return result;
}

test.it.each(['missing', 'malformed'])('refuses consumption when the shared bank observation is %s', async kind => {
  if (kind === 'missing') delete usage.cedar_ember;
  else usage.cedar_ember = { eligible: 'unknown', grants: [] };
  boundary.nativeState.httpReply.body = JSON.stringify(usage);
  test.expect(await consume()).toMatchObject({ outcome: 'unknown', fallback: 'narrow' });
  test.expect(sent).toEqual([]);
});

const resetRequest = z.object({ request_id: z.string() });
