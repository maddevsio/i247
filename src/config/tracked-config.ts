import { setConfigSource } from './config-source.js';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse, YAMLParseError } from 'yaml';
import { configProblem } from './config-diagnostics.js';
import { parseConfig, type FactoryConfig } from './config.js';

/** Read a YAML configuration with project roots resolved against its location. */
export function readTrackedConfig(path: string, readText: (path: string, encoding: 'utf8') => string = readFileSync): FactoryConfig {
  try {
    return setConfigSource(parseConfig(parse(readText(path, 'utf8')), dirname(resolve(path))), path);
  } catch (error) {
    if (error instanceof YAMLParseError) configProblem('$', `Invalid config: ${error.message}; fix YAML in ${path}`, 'Valid YAML configuration', 'version: 1');
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') configProblem('$', `Config file not found: ${path}; set CONFIG to an existing configuration file`, 'An existing configuration file', 'i247.yaml');
    throw error;
  }
}

