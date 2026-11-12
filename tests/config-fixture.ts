import * as ownerConfigFile from '../src/config-file.js';
import type { FactoryConfig } from '../src/config.js';


export function configuration(): FactoryConfig {
  const config = ownerConfigFile.loadConfig('examples/factory.yaml');
  delete config.projects.sample.operatingRules;
  return config;
}
