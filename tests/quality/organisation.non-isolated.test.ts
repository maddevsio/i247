import { afterEach, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runOrganisationCheck } from '../../src/quality/organisation.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture(paths: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'organisation-'));
  roots.push(root);
  copyFileSync(new URL('../../.organisation.json', import.meta.url), join(root, '.organisation.json'));
  for (const path of ['src/domain/owner.ts', 'tests/domain/owner.test.ts', ...paths]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
  return root;
}
const sharedFixtures = Array.from({ length: 64 }, (_, index) => `tests/fixtures/helper-${index}.ts`);

it('accepts entry points, mirrored variants and shared fixtures at the exact directory limit', () => {
  const root = fixture(['src/main.ts', 'tests/domain/owner.failure.test.ts', ...sharedFixtures]);
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
  try { expect(() => runOrganisationCheck()).not.toThrow(); }
  finally { cwd.mockRestore(); }
});
it('reports every top-level domain file, orphan test and over-limit directory', () => {
  const root = fixture(['src/stray.json', 'tests/domain/missing.test.ts', ...sharedFixtures, 'tests/fixtures/extra.txt']);
  writeFileSync(join(root, 'src/stray.json'), '{}');
  expect(() => runOrganisationCheck(root)).toThrow([
    'Invalid placement: src/stray.json (allowed: main.ts or ^.+/.+$; e.g. src/<domain>/<file>)',
    'Orphan test: tests/domain/missing.test.ts (expected src/domain/missing.ts)',
    'Directory file limit: tests/fixtures (65 > 64)',
  ].join('\n'));
});

it('checks workflow paths without parsing source contents', () => {
  const root = fixture(['workflows/t3-host.d.ts', 'workflows/v39/management/queue.ts', 'src/broken/source.ts']);
  writeFileSync(join(root, 'src/broken/source.ts'), 'const broken = ;');
  expect(() => runOrganisationCheck(root, true)).not.toThrow();
  for (const path of ['workflows/management-queue-v38.ts', 'workflows/v39/management/queue-v39.ts']) {
    writeFileSync(join(root, path), '');
  }
  expect(() => runOrganisationCheck(root, true)).toThrow(/workflows\/management-queue-v38\.ts .*workflows\/v38\/management\/queue\.ts/);
  expect(() => runOrganisationCheck(root, true)).toThrow(/workflows\/v39\/management\/queue-v39\.ts .*workflows\/v39\/management\/queue\.ts/);
});


it('rejects redundant prefixes in any source domain and preserves named entry points', () => {
  const root = fixture(['src/board/board.ts', 'src/board/board-query.ts', 'src/t3/nested/nested-query.ts', 'src/ci/ci-identity.ts']);
  expect(() => runOrganisationCheck(root, true)).toThrow([
    'Invalid placement: src/board/board-query.ts repeats its directory name. Use src/board/query.ts.',
    'Invalid placement: src/t3/nested/nested-query.ts repeats its directory name. Use src/t3/nested/query.ts.',
  ].join('\n'));
});
