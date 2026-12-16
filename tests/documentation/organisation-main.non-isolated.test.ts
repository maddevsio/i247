import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('../../tools/documentation/documentation.js');
  vi.doUnmock('../../src/quality/organisation.js');
  vi.doUnmock('../../src/quality/source-portability.ts');
  vi.doUnmock('../../src/quality/migration-integrity.ts');
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('refuses located documentation drift and supports refresh', async () => {
  vi.stubEnv('GITHUB_ACTIONS', 'false');
  vi.resetModules();
  const organisation = vi.fn();
  const portability = vi.fn();
  vi.doMock('../../src/quality/source-portability.ts', () => ({ checkSourcePortability: portability }));
  vi.doMock('../../src/quality/organisation.js', () => ({ runOrganisationCheck: organisation }));
  const check = vi.fn().mockReturnValue(['guide.md:2: invalid']);
  vi.doMock('../../tools/documentation/documentation.js', () => ({ checkDocs: check }));
  await expect(import('../../tools/documentation/organisation-main.ts')).rejects.toThrow('guide.md:2: invalid');
  expect(check).toHaveBeenLastCalledWith(process.cwd(), false);
  vi.resetModules(); check.mockReturnValue([]);
  const original = process.argv;
  process.argv = [...original, '--refresh'];
  try {
    await import('../../tools/documentation/organisation-main.ts');
    expect(check).toHaveBeenLastCalledWith(process.cwd(), true);
    expect(organisation).toHaveBeenCalledTimes(2);
    expect(portability).toHaveBeenCalledWith(process.cwd());
  } finally { process.argv = original; }
});

it('checks published work migrations during hosted organisation checks', async () => {
  vi.stubEnv('GITHUB_ACTIONS', 'true');
  vi.doMock('../../src/quality/organisation.js', () => ({ runOrganisationCheck: vi.fn() }));
  vi.doMock('../../src/quality/source-portability.ts', () => ({ checkSourcePortability: vi.fn() }));
  vi.doMock('../../tools/documentation/documentation.js', () => ({ checkDocs: () => [] }));
  const published = vi.fn(() => ['Published migration changed']);
  vi.doMock('../../src/quality/migration-integrity.ts', () => ({ publishedMigrationErrors: published }));

  await expect(import('../../tools/documentation/organisation-main.ts')).rejects.toThrow('Published migration changed');
  expect(published).toHaveBeenCalledWith(process.cwd());
});
