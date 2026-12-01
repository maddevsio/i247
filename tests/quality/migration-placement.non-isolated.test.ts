import * as child from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { migrationAppendErrors, migrationPlacementErrors } from '../../src/quality/migration-placement.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', { spy: true });

const rootPath = 'config/state/';
const index = rootPath + 'workflow-migrations.ts';
const directory = rootPath + 'migrations/';
const first = directory + '0001-initial.ts';
const next = directory + '0002-next.ts';

it('requires a contiguous migration sequence and matching static imports', () => {
  const root = temporaryDirectory('migration-placement-');
  try {
    const source = join(root.path, 'src');
    mkdirSync(join(source, rootPath), { recursive: true });
    writeFileSync(join(source, index), "import initial from './migrations/0001-initial.js';\n");
    expect(migrationPlacementErrors(root.path, [index, first])).toEqual([]);
    expect(migrationPlacementErrors(root.path, [index, next, first])).toEqual([expect.stringContaining(next)]);
    for (const invalid of ['0001-collision.ts', '0010-gap.ts', '2-invalid.ts']) {
      expect(migrationPlacementErrors(root.path, [index, first, directory + invalid])).toEqual(expect.arrayContaining([expect.stringContaining('expected 0002-<purpose>.ts')]));
    }
  } finally { root.remove(); }
});

it('refuses a change to a published migration in CI', () => {
  const path = 'src/' + first;
  const git = vi.mocked(child.execFileSync).mockReturnValueOnce('').mockReturnValueOnce(path + '\0').mockReturnValueOnce(path + '\0');
  try {
    expect(migrationAppendErrors('/checkout')).toEqual([]);
    expect(migrationAppendErrors('/checkout')).toEqual([expect.stringContaining(path)]);
    expect(git).toHaveBeenLastCalledWith('git', ['diff', '--name-only', '-z', 'refs/remotes/origin/main', 'HEAD', '--', path], expect.objectContaining({ cwd: '/checkout' }));
  } finally { git.mockRestore(); }
});
