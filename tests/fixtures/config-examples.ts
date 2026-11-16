import { parse, stringify } from 'yaml';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import type { FactoryConfig } from '../../src/config/config.js';

/** Materialize the multi-target example with isolated context documents. */
export function twoTargetConfigFile() {
  const temp = temporaryDirectory('example-targets-');
  const path = join(temp.path, 'examples', 'two-target.yaml');
  mkdirSync(join(temp.path, 'examples'));
  const config = parse(readFileSync('examples/two-target.yaml', 'utf8'));
  for (const [id, project] of Object.entries(config.projects) as [string, FactoryConfig['projects'][string]][]) {
    project.root = `../targets/${id}`;
    project.delivery = { ...project.delivery, freshness: 'head-contains-base' };
  }
  writeFileSync(path, stringify(config));
  for (const target of ['alpha', 'beta']) {
    const root = join(temp.path, 'targets', target);
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'README.md'), 'Entry');
    writeFileSync(join(root, 'docs/architecture.md'), 'Architecture');
  }
  return { path, remove: temp.remove };
}
