import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../../scripts/build/launcher-state.mjs';
import { builtInventory, sourceInventory } from './package-policy.ts';
import { packageReadme } from './package-readme.ts';
import { validateArchive } from './package-archive.ts';

export function stagePackage(source: string, output: string, sha: string, origin: 'release' | 'source' = 'release') {
  const paths = sourceInventory(source);
  const scratch = mkdtempSync(join(output, '.package-'));
  const stage = join(scratch, 'package');
  try {
    for (const path of paths) {
      const target = join(stage, path);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(source, path), target);
    }
    run(source, 'make', ['dependencies']);
    run(source, process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', join(stage, 'dist')]);
    writeFileSync(join(stage, 'dist/release.json'), JSON.stringify({ sha, origin }));
    const readme = join(stage, 'README.md');
    const inventory = new Set([...paths, ...builtInventory(stage)]);
    const rendered = packageReadme(readFileSync(readme, 'utf8'), inventory, sha);
    writeFileSync(readme, rendered);
    const packed = join(output, 'i247-package.tgz');
    run(scratch, 'tar', ['-czf', packed, ...[...inventory].map(path => `package/${path}`)]);
    validateArchive(stage, packed, inventory, rendered);
    return packed;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
