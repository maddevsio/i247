import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { organisationErrors, runOrganisationCheck } from '../../src/quality/organisation.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(paths: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'organisation-'));
  roots.push(root);
  for (const path of ['src/domain/owner.ts', 'tests/domain/owner.test.ts', ...paths]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
  return root;
}
const policy = { entryPoints: ['main.ts'], maxFilesPerDirectory: 2 };
it('accepts entry points, mirrored variants and shared fixtures at the exact directory limit', () => {
  const root = fixture(['src/main.ts', 'tests/domain/owner.failure.test.ts', 'tests/fixtures/helper.ts']);
  expect(organisationErrors(root, policy)).toEqual([]);
});
it('reports every top-level domain file, orphan test and over-limit directory', () => {
  const root = fixture(['src/stray.ts', 'tests/domain/missing.test.ts', 'tests/domain/owner.extra.test.ts']);
  expect(organisationErrors(root, policy)).toEqual([
    'Top-level domain file: src/stray.ts',
    'Orphan test: tests/domain/missing.test.ts (expected src/domain/missing.ts)',
    'Directory file limit: tests/domain (3 > 2)',
  ]);
  writeFileSync(join(root, '.organisation.json'), JSON.stringify(policy));
  expect(() => runOrganisationCheck(root)).toThrow('Orphan test:');
});
it.each([0, -1, 1.5])('rejects invalid file limit %s', maxFilesPerDirectory => {
  expect(() => organisationErrors('', { ...policy, maxFilesPerDirectory })).toThrow('positive integer');
});
it('uses the current directory by default and fails closed on missing configuration', () => {
  const root = fixture([]);
  writeFileSync(join(root, '.organisation.json'), JSON.stringify(policy));
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
  try { expect(() => runOrganisationCheck()).not.toThrow(); }
  finally { cwd.mockRestore(); }
  expect(() => runOrganisationCheck(fixture([]))).toThrow('ENOENT');
});
