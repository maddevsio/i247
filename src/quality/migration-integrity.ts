import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = 'state/work-migrations/';
const writer = 'state/work-receipts.ts';
const initial = directory + '0001-checkpoint.ts';

export function migrationRegistrationErrors(root: string, source: string[]): string[] {
  const migrations = source.filter(path => path.startsWith(directory));
  if (!source.includes(writer) && migrations.length === 0) return [];

  // The receipt exporter creates a fresh database with a single schema script.
  const text = source.includes(writer) ? readFileSync(join(root, 'src', writer), 'utf8') : '';
  const registration = /^import (\w+) from '\.\/work-migrations\/0001-checkpoint\.js';$/m.exec(text);
  const executions = [...text.matchAll(/^\s*db\.exec\((\w+)\);$/gm)].map(match => match[1]);
  if (migrations.length !== 1 || migrations[0] !== initial || !registration ||
      executions.length !== 1 || executions[0] !== registration[1] || !startsWithMigration(text, registration[1])) {
    return [`Invalid work receipt migration registration: src/${writer} must execute src/${initial} once as its sole schema migration, immediately after BEGIN and before schema-dependent operations.`];
  }
  return [];
}

function startsWithMigration(text: string, binding: string) {
  const body = /^function createReceipts\(([\s\S]*?)^}/m.exec(text)?.[1] ?? '';
  const [first, second] = body.match(/\bdb\.(?:exec|prepare)\([^)]*\)/g) ?? [];
  return first === "db.exec('BEGIN')" && second === `db.exec(${binding})`;
}

export function publishedMigrationErrors(root: string): string[] {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 5_000 })
    .split('\0').filter(Boolean);
  const main = 'refs/remotes/origin/main';
  const published = git(['ls-tree', '-rz', '--name-only', main, '--', 'src/' + directory]);
  if (!published.length) return [];
  const changed = git(['diff', '--name-only', '-z', main, 'HEAD', '--', ...published]);
  return changed.map(path => `Published migration changed: ${path} (compared with ${main}).`);
}
