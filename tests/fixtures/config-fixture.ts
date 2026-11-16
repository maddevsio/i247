import * as ownerConfigFile from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';


export function configuration(path = 'tests/fixtures/factory.yaml'): FactoryConfig {
  const config = ownerConfigFile.readTrackedConfig(path);
  config.projects = { example: config.projects.i247 ?? config.projects.example };
  Object.assign(config.projects.example, { delivery: { ...config.projects.example.delivery, freshness: 'head-contains-base' } });
  Object.assign(config.projects.example.githubReadiness!, { delivery: { freshness: config.projects.example.delivery.freshness } });
  config.projects.example.ci = { runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' };
  delete config.projects.example.workflow;
  delete config.projects.example.operatingRules;
  delete config.projects.example.operational;
  delete config.projects.example.sensors;
  delete config.projects.example.capacity.throttle;
  return config;
}
