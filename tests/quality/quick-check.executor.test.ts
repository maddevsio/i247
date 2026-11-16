import { expect, it } from 'vitest';
import { quickExecute } from '../../src/quality/quick-check.js';

it('captures controlled child output larger than the old 1 MiB default', () => {
  const size = 1_100_000;
  const result = quickExecute(process.execPath, ['-e', `process.stdout.write('x'.repeat(${size}))`]);
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stdout).toHaveLength(size);
});

it('exposes ENOBUFS for a child that exceeds the bounded buffer', () => {
  const result = quickExecute(process.execPath, ['-e', `process.stdout.write('x'.repeat(${16 * 1024 * 1024 + 1}))`]);
  expect(result.status).toBeNull();
  expect((result.error as NodeJS.ErrnoException | undefined)?.code).toBe('ENOBUFS');
});
