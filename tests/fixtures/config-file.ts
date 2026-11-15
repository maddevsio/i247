import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { configuration } from './configuration.js';

/** Isolated trusted configuration for mocked GitHub command boundaries. */
export function fixtureConfigFile() {
  const directory = temporaryDirectory('factory-config-');
  const path = join(directory.path, 'config.json');
  writeFileSync(path, JSON.stringify(configuration()));
  return { path, remove: directory.remove };
}
