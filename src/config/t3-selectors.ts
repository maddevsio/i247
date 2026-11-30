import { selectedConfigSource } from './config-source.js';
import type { FactoryConfig } from './config.js';
import { configuredValue } from './environment-reference.js';

export function t3Environment(config: FactoryConfig): string | undefined {
  return config.t3 && configuredValue(config.t3.environmentId, 't3.environmentId', /^[A-Za-z0-9-]+$/, selectedConfigSource(config));
}

export function t3Project(config: FactoryConfig): string | undefined {
  const project = config.t3?.management?.params.project;
  return project && configuredValue(project, 't3.management.params.project', undefined, selectedConfigSource(config));
}
