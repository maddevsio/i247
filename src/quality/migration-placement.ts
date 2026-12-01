import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = 'src/config/state/migrations';
const indexPath = 'src/config/state/workflow-migrations.ts';
const revisionWidth = 4;
const migrationGitTimeoutMs = 5_000;

export function migrationPlacementErrors(root: string, source: string[]) {
  if (!source.includes('config/state/workflow-migrations.ts')) return [];
  const filenames = source.filter(path => path.startsWith('config/state/migrations/')).sort();
  const index = readFileSync(join(root, indexPath), 'utf8');
  const imports = new Map([...index.matchAll(/^import (\w+) from '\.\/migrations\/([^']+)\.js';$/gm)]
    .map(([, binding, filename]) => [binding, filename + '.ts']));
  const registry = /^const migrations = \[([\s\S]*?)\];$/m.exec(index)?.[1];
  const applied = registry?.split(',').map(binding => binding.trim()).map(binding => imports.get(binding));
  if (!applied || applied.length > filenames.length) {
    return [`Invalid migration execution registry in ${indexPath}. List each migration once in revision order.`];
  }
  return filenames.flatMap((path, ordinal) => {
    const filename = path.slice('config/state/migrations/'.length);
    const number = String(ordinal + 1).padStart(revisionWidth, '0');
    if (!/^[0-9]{4}-[a-z][a-z0-9-]*\.ts$/.test(filename) || !filename.startsWith(`${number}-`)) {
      return [`Invalid migration: ${directory}/${filename} (expected ${number}-<purpose>.ts)`];
    }
    if (filename !== applied[ordinal]) return [`Missing or out-of-order migration in execution registry: ${directory}/${filename} in ${indexPath}`];
    return [];
  });
}

/** Compare published revisions against the fetched upstream main tree in CI. */
export function migrationAppendErrors(root: string) {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: migrationGitTimeoutMs });
  const main = 'refs/remotes/origin/main';
  const published = git(['ls-tree', '-rz', '--name-only', main, '--', directory]).split('\0').filter(Boolean);
  if (!published.length) return [];
  const changed = git(['diff', '--name-only', '-z', main, 'HEAD', '--', ...published]).split('\0').filter(Boolean);
  return changed.map(path => `Published migration changed: ${path}. Add the next revision after ${main}.`);
}
