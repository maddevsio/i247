import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { migrationRegistrationErrors, publishedMigrationErrors } from '../../src/quality/migration-integrity.js';

vi.mock('node:child_process');
vi.mock('node:fs');
const migration = 'state/work-migrations/0001-checkpoint.ts';
const writer = 'state/work-receipts.ts';
const migrationImport = "import schema from './work-migrations/0001-checkpoint.js';";
const registration = `${migrationImport}
function createReceipts() {
  db.exec('BEGIN');
  db.exec(schema);
  db.prepare('INSERT INTO installation VALUES (?)').run(installation);
}`;

it('checks the sole schema script and its execution by the work receipt writer', () => {
  const files = [writer, migration];
  const check = (source: string[]) => migrationRegistrationErrors('/checkout', source);
  const message: unknown = expect.stringContaining('Invalid work receipt migration registration');

  vi.mocked(readFileSync).mockReturnValue(registration);
  expect(check([])).toEqual([]);
  expect(check(files)).toEqual([]);
  expect(check([migration])).toEqual([message]);
  expect(check([writer])).toEqual([message]);
  expect(check([writer, 'state/work-migrations/0002-checkpoint.ts'])).toEqual([message]);

  vi.mocked(readFileSync).mockReturnValue(migrationImport + '\n  db.exec(schema);');
  expect(check(files)).toEqual([message]);
  vi.mocked(readFileSync).mockReturnValue('  db.exec(schema);');
  expect(check(files)).toEqual([message]);
  vi.mocked(readFileSync).mockReturnValue(registration + '\n  db.exec(schema);');
  expect(check(files)).toEqual([message]);
  vi.mocked(readFileSync).mockReturnValue(registration.replace('exec(schema)', 'exec(other)'));
  expect(check(files)).toEqual([message]);
});

it('checks published paths for modifications and removals against upstream main', () => {
  const git = vi.mocked(execFileSync);
  const path = 'src/' + migration;
  const upstream = 'refs/remotes/origin/main';
  git.mockReturnValueOnce('').mockReturnValueOnce(path + '\0').mockReturnValueOnce(path + '\0');
  expect(publishedMigrationErrors('/checkout')).toEqual([]);
  expect(publishedMigrationErrors('/checkout')).toEqual([expect.stringContaining(path)]);
  expect(git).toHaveBeenCalledTimes(3);
  expect(git).toHaveBeenLastCalledWith('git', ['diff', '--name-only', '-z', upstream, 'HEAD', '--', path], {
    cwd: '/checkout', encoding: 'utf8', timeout: 5_000,
  });
});
