import { afterAll } from 'vitest';
import { fixtureConfigFile } from './config-file.js';

/** Own a neutral CLI config for the lifetime of the calling test file. */
export function scopedConfigFile() {
  const file = fixtureConfigFile();
  afterAll(file.remove);
  return file;
}
