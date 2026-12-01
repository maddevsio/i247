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

it('requires a contiguous migration sequence and matching execution registry', () => {
  const root = temporaryDirectory('migration-placement-');
  try {
    const source = join(root.path, 'src');
    mkdirSync(join(source, rootPath), { recursive: true });
    const initial = "import initial from './migrations/0001-initial.js';\n";
    const registry = (imports: string, order: string) => writeFileSync(join(source, index), `${imports}const migrations = [${order}];\n`);
    registry(initial, 'initial');
    expect(migrationPlacementErrors(root.path, [index, first])).toEqual([]);
    expect(migrationPlacementErrors(root.path, [index, next, first])).toEqual([expect.stringContaining(next)]);
    const imports = initial + "import next from './migrations/0002-next.js';\n";
    registry(imports, 'initial, next');
    expect(migrationPlacementErrors(root.path, [index, next, first])).toEqual([]);
    for (const order of ['initial', 'next, initial']) {
      registry(imports, order);
      expect(migrationPlacementErrors(root.path, [index, first, next])).toContainEqual(expect.stringContaining(next));
    }
    writeFileSync(join(source, index), initial);
    expect(migrationPlacementErrors(root.path, [index, first])).toContainEqual(expect.stringContaining('Invalid migration execution registry'));
    registry(initial, 'initial, initial');
    expect(migrationPlacementErrors(root.path, [index, first])).toContainEqual(expect.stringContaining('Invalid migration execution registry'));
    registry(initial, 'initial');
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
