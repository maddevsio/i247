import { expect, it } from 'vitest';
import { assertBodyBudget } from '../../src/github/body-budget.js';

it('checks the platform cap using UTF-8 bytes', () => {
  expect(() => assertBodyBudget('я'.repeat(32768))).not.toThrow();
  expect(() => assertBodyBudget('a'.repeat(65537))).toThrow('65536-byte cap');
  expect(() => assertBodyBudget('я'.repeat(32769))).toThrow('65536-byte cap');
});
