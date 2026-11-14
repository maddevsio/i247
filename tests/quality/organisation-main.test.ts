import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.doUnmock('../../src/documentation/documentation.js'); vi.resetModules(); });

it('executes the organisation entry point against the repository', async () => {
  await expect(import('../../src/quality/organisation-main.ts')).resolves.toBeDefined();
});
it('refuses located documentation drift and supports refresh', async () => {
  vi.resetModules();
  const check = vi.fn().mockReturnValue(['guide.md:2: invalid']);
  vi.doMock('../../src/documentation/documentation.js', () => ({ checkDocs: check }));
  await expect(import('../../src/quality/organisation-main.ts')).rejects.toThrow('guide.md:2: invalid');
  vi.resetModules(); check.mockReturnValue([]);
  const original = process.argv;
  process.argv = [...original, '--refresh'];
  try {
    await import('../../src/quality/organisation-main.ts');
    expect(check).toHaveBeenLastCalledWith(process.cwd(), true);
  } finally { process.argv = original; }
});
