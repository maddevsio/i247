import { onTestFinished } from 'vitest';
import { join } from 'node:path';
import * as fs from 'node:fs';
import * as yaml from 'yaml';
import { configuration } from './config-fixture.js';
import * as temporary from './temp-directory.js';

export function operationalScenario(driver: 'file' | 'github-variables' = 'file') {
  const temp = temporary.temporaryDirectory('operational-');
  onTestFinished(temp.remove);
  const config = configuration();
  config.projects.example.githubReadiness!.testFixture = true;
  const file = join(temp.path, 'config.yaml');
  const store = join(temp.path, 'overlay.yaml');
  config.projects.example.operational = driver === 'file' ? { driver, path: store } : { driver };
  fs.writeFileSync(file, yaml.stringify(config));
  return { temp, config, file, store };
}
