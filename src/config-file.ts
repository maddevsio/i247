import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { parseConfig } from './config.js';
import type { FactoryConfig } from './config.js';

/** Read a YAML configuration with project roots resolved against its location. */
export function loadConfig(path: string): FactoryConfig {
  return parseConfig(parse(readFileSync(path, 'utf8')), dirname(resolve(path)));
}
