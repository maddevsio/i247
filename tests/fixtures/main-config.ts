import { afterAll } from 'vitest';
import { fixtureConfigFile } from './file.js';

export const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);
