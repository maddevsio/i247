import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { expect, it } from 'vitest';
import { stalledAdvice } from '../../src/task/stalled-advice.js';
import { stalledAdviceSchema } from '../../src/config/config.js';

const limits = { ownReturns: 3, externalReturns: 3, afterHours: 6 };
const counts = { ownReturns: 0, externalReturns: 0, ageHours: 6 };
const age = { level: 1, metric: 'ageHours' as const, at: 6, action: 'Reduce scope to the remaining user outcome.' };
const own = { level: 2, metric: 'ownReturns' as const, at: 3, action: 'Inspect the recurring defect.' };
const external = { level: 2, metric: 'externalReturns' as const, at: 3, action: 'Resolve the ownership conflict.' };

it('matches inclusive boundaries and selects the highest level across simultaneous causes', () => {
  const policy = { rules: [age, own, external, { ...age, level: 3, at: 12 }] };
  expect(stalledAdvice({ ...counts, ageHours: 5.99 }, true, limits, policy)).toBeNull();
  expect(stalledAdvice(counts, true, limits, policy)).toEqual(age);
  expect(stalledAdvice({ ...counts, ownReturns: 2 }, true, limits, policy)).toEqual(age);
  expect(stalledAdvice({ ...counts, ownReturns: 3, externalReturns: 3 }, true, limits, policy)).toEqual(own);
  expect(stalledAdvice({ ...counts, ownReturns: 3, externalReturns: 3, ageHours: 12 }, true, limits, policy)).toMatchObject({ level: 3, at: 12 });
  expect(stalledAdvice({ ...counts, externalReturns: 3 }, true, limits, policy)).toEqual(external);
});

it('uses configured order only to break equal-level ties', () => {
  const facts = { ...counts, ownReturns: 3, externalReturns: 3 };
  expect(stalledAdvice(facts, true, limits, { rules: [external, own] })).toEqual(external);
  expect(stalledAdvice(facts, true, limits, { rules: [own, external] })).toEqual(own);
});

it('keeps disabled, inactive and unmatched advice quiet without overriding detection', () => {
  expect(stalledAdvice(counts, true, limits, { enabled: false, rules: [age] })).toBeNull();
  expect(stalledAdvice(counts, false, limits, { rules: [age] })).toBeNull();
  expect(stalledAdvice(counts, true, limits, { rules: [own] })).toBeNull();
});

it('provides one concise default action from the existing cause thresholds', () => {
  expect(stalledAdvice(counts, true, limits)).toMatchObject({ level: 0, metric: 'ageHours', at: 6 });
  expect(stalledAdvice({ ...counts, ownReturns: 3, externalReturns: 3 }, true, limits, {})).toMatchObject({ metric: 'ownReturns', action: asymmetric.stringContaining('recurring defect') });
  expect(stalledAdvice({ ...counts, externalReturns: 3 }, true, limits)).toMatchObject({ metric: 'externalReturns', action: asymmetric.stringContaining('ownership conflict') });
});

it('validates compact rules with clear ambiguity and threshold errors', () => {
  expect(stalledAdviceSchema.parse({})).toEqual({ enabled: true, rules: [] });
  expect(() => stalledAdviceSchema.parse({ rules: [age, { ...age, level: 4 }] })).toThrow('Duplicate metric/threshold');
  expect(() => stalledAdviceSchema.parse({ rules: [{ ...own, at: 1.5 }] })).toThrow('Return thresholds must be positive safe integers');
  for (const at of [0, -1, Infinity]) expect(() => stalledAdviceSchema.parse({ rules: [{ ...age, at }] })).toThrow();
  for (const level of [0, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => stalledAdviceSchema.parse({ rules: [{ ...age, level }] })).toThrow();
  for (const action of ['', 'a\nb', 'x'.repeat(181)]) expect(() => stalledAdviceSchema.parse({ rules: [{ ...age, action }] })).toThrow();
  expect(() => stalledAdviceSchema.parse({ unknown: true })).toThrow();
  expect(() => stalledAdviceSchema.parse({ rules: [{ ...age, metric: 'priority' }] })).toThrow();
  expect(stalledAdviceSchema.parse({ rules: [{ ...age, at: 0.5 }] }).rules[0].at).toBe(0.5);
});

it('evaluates frozen facts and policy without mutation or intervention', () => {
  const facts = Object.freeze({ ...counts });
  const policy = Object.freeze({ rules: [Object.freeze({ ...age })] });
  expect(stalledAdvice(facts, true, Object.freeze(limits), policy)).toEqual(age);
  expect(facts).toEqual(counts);
  expect(policy.rules).toEqual([age]);
});
