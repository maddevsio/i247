import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = 'src/config/state/migrations';
const indexPath = 'src/config/state/workflow-migrations.ts';
const revisionWidth = 4;

export function migrationPlacementErrors(root: string, source: string[]) {
  if (!source.includes('config/state/workflow-migrations.ts')) return [];
  const filenames = source.filter(path => path.startsWith('config/state/migrations/')).sort();
  const index = readFileSync(join(root, indexPath), 'utf8');
  const imports = [...index.matchAll(/from '\.\/migrations\/([^']+)\.js'/g)].map(match => match[1] + '.ts');
  return filenames.flatMap((path, ordinal) => {
    const filename = path.slice('config/state/migrations/'.length);
    const number = String(ordinal + 1).padStart(revisionWidth, '0');
    if (!/^[0-9]{4}-[a-z][a-z0-9-]*\.ts$/.test(filename) || !filename.startsWith(`${number}-`)) {
      return [`Invalid migration: ${directory}/${filename} (expected ${number}-<purpose>.ts)`];
    }
    if (filename !== imports[ordinal]) return [`Missing ordered migration import: ${directory}/${filename} in ${indexPath}`];
    return [];
  });
}
