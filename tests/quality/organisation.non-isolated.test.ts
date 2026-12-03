import { afterEach, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkPlacement } from '../../src/quality/organisation-placement.js';
import { runOrganisationCheck } from '../../src/quality/organisation.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(paths: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'organisation-'));
  roots.push(root);
  copyFileSync('.organisation.json', join(root, '.organisation.json'));
  for (const path of ['src/domain/owner.ts', 'tests/domain/owner.test.ts', ...paths]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
  return root;
}
const sharedFixtures = Array.from({ length: 64 }, (_, index) => `tests/fixtures/helper-${index}.ts`);

it('accepts entry points, mirrored variants and shared fixtures at the exact directory limit', () => {
  const root = fixture(['src/main.ts', 'src/state/work-migrations/0001-checkpoint.ts', 'tests/domain/owner.failure.test.ts', ...sharedFixtures]);
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
  try { expect(() => runOrganisationCheck()).not.toThrow(); }
  finally { cwd.mockRestore(); }
});
it('reports every top-level domain file, orphan test and over-limit directory', () => {
  const root = fixture(['src/stray.json', 'tests/domain/missing.test.ts', ...sharedFixtures, 'tests/fixtures/extra.txt']);
  writeFileSync(join(root, 'src/stray.json'), '{}');
  expect(() => runOrganisationCheck(root)).toThrow([
    'Top-level domain file: src/stray.json; use src/<domain>/<file>',
    'Orphan test: tests/domain/missing.test.ts (expected src/domain/missing.ts)',
    'Directory file limit: tests/fixtures (65 > 64)',
  ].join('\n'));
});

it('rejects a misplaced binary helper in the paths-only pass', () => {
  const root = fixture(['bin/i247.mjs', 'bin/build.mjs', 'src/state/work-migrations/bad.ts', 'src/runtime/t3-read-transport.ts']);
  expect(checkPlacement(root).errors).toEqual([
    'Invalid placement: bin/build.mjs; put build helpers in scripts/build/.',
    'Invalid migration placement: src/state/work-migrations/bad.ts; use src/state/work-migrations/0001-purpose.ts.',
    'Invalid placement: src/runtime/t3-read-transport.ts; use src/t3/read-transport.ts.',
  ]);
});
