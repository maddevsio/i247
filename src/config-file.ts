import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { VerbRefusal } from './verb-refusal.js';
import { parse, YAMLParseError } from 'yaml';
import { parseConfig } from './config.js';
import type { FactoryConfig } from './config.js';

/** Read a YAML configuration with project roots resolved against its location. */
export function loadConfig(path: string): FactoryConfig {
  try {
    return parseConfig(parse(readFileSync(path, 'utf8')), dirname(resolve(path)));
  } catch (error) {
    if (error instanceof YAMLParseError) throw new VerbRefusal(`Invalid config: ${error.message}; fix YAML in ${path}`);
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw new VerbRefusal(`Config file not found: ${path}; set CONFIG to an existing configuration file`);
    throw error;
  }
}
