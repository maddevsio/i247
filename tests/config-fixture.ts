import * as ownerConfigFile from '../src/config-file.js';
import type { FactoryConfig } from '../src/config.js';


export function configuration(): FactoryConfig {
  const config = ownerConfigFile.loadConfig('examples/factory.yaml');
  config.projects = { example: config.projects.i247 ?? config.projects.example };
  config.projects.example.ci = { runners: 1, precedence: 'always', localCheck: 'full' };
  delete config.projects.example.operatingRules;
  delete config.projects.example.capacity.throttle;
  return config;
}
