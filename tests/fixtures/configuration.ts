import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { policyConfiguration } from './configuration/policy.js';
import { ciConfiguration } from './configuration/ci.js';
import { readinessConfiguration } from './configuration/readiness.js';
import { sourcesConfiguration } from './configuration/sources.js';

export function configuration(): FactoryConfig {
  const config = loadConfig(new URL('./factory.yaml', import.meta.url).pathname);
  config.projects = { example: config.projects.i247 ?? config.projects.example };
  policyConfiguration(config);
  ciConfiguration(config);
  readinessConfiguration(config);
  sourcesConfiguration(config);
  return config;
}
