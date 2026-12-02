import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.doUnmock('../../src/documentation/documentation.js'); vi.doUnmock('../../src/quality/organisation.js'); vi.doUnmock('../../src/quality/migration-placement.ts'); vi.unstubAllEnvs(); vi.resetModules(); });

it('refuses located documentation drift and supports refresh', async () => {
  vi.resetModules();
  vi.stubEnv('GITHUB_ACTIONS', 'false');
  const organisation = vi.fn();
  vi.doMock('../../src/quality/organisation.js', () => ({ runOrganisationCheck: organisation }));
  const check = vi.fn().mockReturnValue(['guide.md:2: invalid']);
  vi.doMock('../../src/documentation/documentation.js', () => ({ checkDocs: check }));
  await expect(import('../../src/quality/organisation-main.ts')).rejects.toThrow('guide.md:2: invalid');
  expect(check).toHaveBeenLastCalledWith(process.cwd(), false);
  vi.resetModules(); check.mockReturnValue([]);
  const append = vi.fn().mockReturnValue([]);
  vi.doMock('../../src/quality/migration-placement.ts', () => ({ migrationAppendErrors: append }));
  vi.stubEnv('GITHUB_ACTIONS', 'true');
  const original = process.argv;
  process.argv = [...original, '--refresh'];
  try {
    await import('../../src/quality/organisation-main.ts');
    expect(check).toHaveBeenLastCalledWith(process.cwd(), true);
    expect(append).toHaveBeenCalledWith(process.cwd());
    process.argv = [...original, '--placement-only'];
    vi.resetModules();
    await import('../../src/quality/organisation-main.ts');
    expect(organisation).toHaveBeenLastCalledWith(process.cwd(), true);
    expect(append).toHaveBeenCalledOnce();
  } finally { process.argv = original; }
});
