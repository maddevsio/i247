import { afterAll } from 'vitest';
import { fixtureConfigFile } from './config-file.js';

export const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);
