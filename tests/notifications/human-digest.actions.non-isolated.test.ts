import { expect, it } from 'vitest';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import { creditPolicy } from '../fixtures/notifications/quota-policy.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

it('keeps policy facts in owner layout while operational action hints stay out of Telegram', () => {
  const message = { ...digestFixture(), quotaActors: ['dispatch'] };
  const data = message.digest!.sensors[0].data as CapacitySnapshot & { throttling?: Record<string, ReturnType<typeof creditPolicy>> };
  const policy = creditPolicy();
  policy.mode = 'stop';
  Object.assign(policy.reasons[0], { affectedRoles: ['builder', 'reviewer'], visibilityOnly: false, selectedRemedy: 'stop' });
  data.throttling = { [message.digest!.project]: policy };
  message.digest!.sensors[0].actNow = true;
  const before = structuredClone(message), text = humanDigest(message, 'ru', 'Europe/Moscow');
  expect(text).toContain('<b>Квоты</b>');
  expect(text).toContain('Ограничение: stop');
  expect(text).not.toMatch(/dispatch:|при новом назначении|Требуется действие|Доказательство:/);
  expect(message).toEqual(before);
  data.throttling[message.digest!.project] = creditPolicy();
  data.products[0].quota.ordinary_usage_allowed = false;
  expect(humanDigest(message, 'en')).toContain('credits continuation permitted by policy');
  expect(humanDigest(message, 'en')).not.toContain('Action needed');
});
