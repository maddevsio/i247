import { expect, it, vi } from 'vitest';
import { assertBodyBudget } from '../../src/github/body-budget.js';

it('publishes above the soft target with a notice, up to the UTF-8 hard cap', () => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  assertBodyBudget('a'.repeat(60000));
  expect(stderr).not.toHaveBeenCalled();
  assertBodyBudget('a'.repeat(65536));
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('notice: body exceeds 60000-byte target'));
  expect(() => assertBodyBudget('a'.repeat(65537))).toThrow('65536-byte cap');
  expect(() => assertBodyBudget('я'.repeat(32769), 70000)).toThrow('65536-byte cap');
});
