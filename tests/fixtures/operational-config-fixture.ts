import { z } from 'zod';
import { onTestFinished } from 'vitest';
import { join } from 'node:path';
import * as fs from 'node:fs';
import * as yaml from 'yaml';
import { configuration } from './config-fixture.js';
import * as temporary from './temp-directory.js';

const operationalOutput = z.object({
  values: z.array(z.looseObject({ key: z.string(), value: z.unknown(), source: z.string() })),
});

export function readOperationalValues(output: string) {
  return operationalOutput.parse(JSON.parse(output)).values;
}

export function operationalScenario(driver: 'file' | 'github-variables' = 'file') {
  const temp = temporary.temporaryDirectory('operational-');
  onTestFinished(temp.remove);
  const config = configuration();
  config.githubReadiness!.testFixture = true;
  config.state.directory = join(temp.path, 'managed');
  const file = join(temp.path, 'config.yaml');
  const store = join(temp.path, 'overlay.yaml');
  config.operational = driver === 'file' ? { driver, path: store } : { driver };
  fs.writeFileSync(file, yaml.stringify(config));
  return { temp, config, file, store };
}

export function desiredScenario() {
  const scenario = operationalScenario();
  delete scenario.config.operational;
  fs.writeFileSync(scenario.file, yaml.stringify(scenario.config));
  return scenario;
}
