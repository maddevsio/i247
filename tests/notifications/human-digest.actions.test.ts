import { expect, it } from 'vitest';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import { creditPolicy } from '../fixtures/notifications/quota-policy.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

function restriction() {
  const message = { ...digestFixture(), quotaActors: ['dispatch'] };
  const data = message.digest!.sensors[0].data as CapacitySnapshot & { throttling?: Record<string, ReturnType<typeof creditPolicy>> };
  const quota = data.products[0].quota;
  quota.ordinary_usage_allowed = false;
  Object.assign(quota.pools[0].windows[0], { remaining_percent: 0, used_percent: 100, state: 'exhausted' });
  const policy = creditPolicy(), reason = policy.reasons[0];
  Object.assign(reason, { bucket: 'codex/300', affectedRoles: ['builder', 'reviewer'], visibilityOnly: false, selectedRemedy: 'stop' });
  policy.mode = 'stop';
  data.throttling = { [message.digest!.project]: policy };
  return { message, data, quota, policy, reason };
}

it('names the configured assignment actor and observed condition for fresh scoped stop/narrow restrictions without claiming existing assignments blocked', () => {
  const { message, policy, reason } = restriction();
  const before = structuredClone(message);
  expect(humanDigest(message, 'ru', 'UTC')).toContain('dispatch: при новом назначении ролям builder, reviewer на codex не выбирать этот провайдер до обновления политики; наблюдается 0% &lt; 1%.');
  expect(humanDigest(message, 'en', 'UTC')).toContain('dispatch: for new assignments to builder, reviewer on codex, do not select this provider until policy changes; observed 0% &lt; 1%.');
  expect(message).toEqual(before);
  expect(compactDigest(message.digest!)).not.toContain('dispatch:');
  policy.mode = 'narrow'; reason.strategy = 'narrow'; reason.cap = 2;
  expect(humanDigest(message, 'ru')).toContain('соблюдать лимит исполнителей: 2');
  expect(humanDigest(message, 'en')).toContain('respect implementer limit: 2');
  reason.cap = null;
  expect(humanDigest(message, 'en')).not.toContain('dispatch:');
});

it('does not invent a required quota action from balance, selected paid continuation or unscoped/stale policy', () => {
  const { message, data, quota, policy, reason } = restriction();
  const body = () => humanDigest(message, 'en', 'UTC');
  message.digest!.sensors[0].actNow = true;
  quota.pools[0].credits = { balance: 125.5, unlimited: false, has_credits: true };
  delete data.throttling;
  expect(body()).not.toMatch(/dispatch:|credits continuation|Action needed|limit requests/);
  expect(body()).toContain('GitHub: budget low.');
  expect(humanDigest(message, 'ru')).toContain('GitHub: бюджет низкий.');
  data.throttling = { [message.digest!.project]: creditPolicy() };
  expect(body()).toContain('credits continuation permitted by policy');
  expect(body()).not.toMatch(/dispatch:|Action needed/);
  data.throttling[message.digest!.project] = policy;
  delete reason.affectedRoles;
  expect(body()).not.toContain('dispatch:');
  reason.affectedRoles = ['builder']; reason.freshness = 'last_known';
  expect(body()).not.toContain('dispatch:');
  reason.freshness = 'fresh'; reason.visibilityOnly = true;
  expect(body()).not.toContain('dispatch:');
  reason.visibilityOnly = false; reason.remaining = null;
  expect(body()).not.toContain('dispatch:');
  reason.remaining = 0; reason.strategy = 'notify'; reason.selectedRemedy = 'notify';
  expect(body()).not.toContain('dispatch:');
  reason.strategy = 'stop'; reason.selectedRemedy = 'stop'; reason.bucket = 'claude/300';
  expect(body()).not.toContain('dispatch:');
  reason.bucket = 'codex/300'; data.freshness = 'stale';
  expect(body()).not.toContain('dispatch:');
  data.freshness = 'fresh'; message.quotaActors = [];
  expect(body()).not.toContain('dispatch:');
});
