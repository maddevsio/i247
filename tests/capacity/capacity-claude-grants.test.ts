import * as fixture from '../fixtures/native-quota-fixture.js';
import { expect, it } from 'vitest';
import { collectClaude } from '../../src/capacity/capacity-claude.js';
const grant = { id: 'grant_1', resets_left: 2, usable_now: false, paused: false, clears: ['seven_day'] };
it('reads active unpaused grant totals without inferring eligibility or consuming resets', async () => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, cedar_ember: { eligible: false, next_grant_id: null, grants: [
    grant, { ...grant, ends_at: fixture.reset }, { ...grant, paused: true }, { ...grant, resets_left: 0 },
    { ...grant, starts_at: fixture.reset }, { ...grant, ends_at: new Date(fixture.now).toISOString() },
    { ...grant, starts_at: new Date(fixture.now).toISOString(), ends_at: null },
  ] } });
  expect((await collectClaude()).quota.resets).toEqual({ available_count: 6, expires_at: [new Date(fixture.reset).toISOString()] });
  expect(fixture.nativeState.get).toHaveBeenCalledOnce();
  expect(fixture.nativeState.get.mock.calls[0][0]).toContain('?cedar_ember=1&skip_spend=1');
});
it.each([undefined, {}, { eligible: true, grants: [{ ...grant, resets_left: -1 }] }])('keeps invalid grant bank %j unknown while reading ordinary windows', async cedar_ember => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, cedar_ember });
  expect((await collectClaude()).quota).toMatchObject({ status: 'available', resets: null });
});
it('reports a validated empty bank as zero', async () => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, cedar_ember: { eligible: true, grants: [] } });
  expect((await collectClaude()).quota.resets).toEqual({ available_count: 0, expires_at: [] });
});
