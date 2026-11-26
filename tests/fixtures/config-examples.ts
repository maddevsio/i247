import { z } from 'zod';
import { parse, stringify } from 'yaml';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';

const mapping = z.record(z.string(), z.unknown());
const bootstrapTemplate = z.looseObject({
  delivery: mapping,
  githubReadiness: z.looseObject({ ciSource: mapping }),
});

/** Two independent configs and roots exercise the one-config/one-project contract. */
export function twoTargetConfigFile() {
  const temp = temporaryDirectory('example-targets-');
  const paths: Record<string, string> = {};
  mkdirSync(join(temp.path, 'examples'));
  const baseline = bootstrapTemplate.parse(parse(readFileSync('tests/fixtures/configuration/legacy-bootstrap.yaml', 'utf8')));
  for (const id of ['alpha', 'beta']) {
    const config = structuredClone(baseline);
    config.id = id; config.root = `../targets/${id}`;
    config.delivery = { ...config.delivery, freshness: 'head-contains-base' };
    config.githubReadiness.repository = `example/${id}`;
    config.githubReadiness.ciSource = { ...config.githubReadiness.ciSource, repository: `example/${id}`, workflow: `${id}.yml` };
    config.state = { directory: `.state/${id}` };
    paths[id] = join(temp.path, 'examples', `${id}.yaml`);
    writeFileSync(paths[id], stringify(config));
    const root = join(temp.path, 'targets', id);
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'README.md'), 'Entry');
    writeFileSync(join(root, 'docs/architecture.md'), 'Architecture');
  }
  return { path: paths.alpha, paths, remove: temp.remove };
}
