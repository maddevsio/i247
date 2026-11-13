import { expect, it, vi } from 'vitest';
import { writeReferences } from '../../src/reference/reference-write.ts';

vi.mock('../../src/reference/reference-write.ts', () => ({ writeReferences: vi.fn() }));

it('generates references for the invocation checkout', async () => {
  await import('../../src/reference/reference-main.ts');
  expect(writeReferences).toHaveBeenCalledExactlyOnceWith(process.cwd());
});
