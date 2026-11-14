import type { FactoryConfig } from '../../../src/config/config.js';

export function ciConfiguration(config: FactoryConfig) {
  config.projects.example.delivery = { freshness: 'head-contains-base' };
  config.projects.example.githubReadiness!.delivery = config.projects.example.delivery;
  config.projects.example.ci = { runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' };
}
