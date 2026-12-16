import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../scripts/build/launcher-state.mjs';
import { builtInventory, sourceInventory } from './package-policy.ts';
import { packageReadme } from './package-readme.ts';

function archiveFiles(root: string, archive: string, expected: Set<string>) {
  const prefix = 'package/';
  const names = run(root, 'tar', ['-tzf', archive]).trimEnd().split('\n');
  const types = run(root, 'tar', ['-tvzf', archive]).trimEnd().split('\n');
  for (const [index, name] of names.entries()) {
    if (name.split('/').includes('node_modules')) {
      throw new Error(`Unexpected bundled dependency archive member: ${name}`);
    }
    if (types[index]?.[0] !== '-' || !name.startsWith(prefix) || !expected.delete(name.slice(prefix.length))) {
      throw new Error(`Unexpected archive member or type: ${name}`);
    }
  }
  if (expected.size) throw new Error(`Missing archive member: ${[...expected][0]}`);
}

export function checkArchive(root: string, archive: string, sourceRoot: string, sha: string) {
  const paths = new Set([...sourceInventory(sourceRoot), ...builtInventory(root)]);
  const original = readFileSync(join(sourceRoot, 'README.md'), 'utf8');
  validateArchive(root, archive, paths, packageReadme(original, paths, sha));
}

export function validateArchive(root: string, archive: string, paths: Set<string>, expectedReadme: string) {
  archiveFiles(root, archive, paths);
  const readme = run(root, 'tar', ['-xOzf', archive, 'package/README.md']);
  if (readme !== expectedReadme) throw new Error('Archive README.md has incorrect or unpinned links');
}
