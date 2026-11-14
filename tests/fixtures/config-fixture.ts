import * as ownerConfigFile from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';


export function configuration(path = 'config/i247.yaml'): FactoryConfig {
  const config = ownerConfigFile.readTrackedConfig(path);
  config.projects = { example: config.projects.i247 ?? config.projects.example };
  Object.assign(config.projects.example, { delivery: { freshness: 'head-contains-base' } });
  Object.assign(config.projects.example.githubReadiness!, { delivery: config.projects.example.delivery });
  config.projects.example.ci = { runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' };
  delete config.projects.example.operatingRules;
  delete config.projects.example.operational;
  delete config.projects.example.capacity.throttle;
  // Generic temporary projects opt into their own addressed documents.
  for (const role of Object.values(config.roles)) delete role.context;
  return config;
}
