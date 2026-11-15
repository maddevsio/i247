import { configuration as baseConfiguration } from './config-fixture.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { policyConfiguration } from './configuration/policy.js';
import { readinessConfiguration } from './configuration/readiness.js';
import { sourcesConfiguration } from './configuration/sources.js';

export function configuration(): FactoryConfig {
  const config = baseConfiguration(new URL('./factory.yaml', import.meta.url).pathname);
  policyConfiguration(config);
  readinessConfiguration(config);
  sourcesConfiguration(config);
  return config;
}
