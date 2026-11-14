import type { FactoryConfig } from '../../../src/config/config.js';

export function sourcesConfiguration(config: FactoryConfig) {
  // Unit scenarios opt into controlled sources instead of the machine's live Fleet.
  delete config.projects.example.githubReadiness!.stateLabels;
  delete config.projects.example.githubReadiness!.issueStateLabels;
  delete config.capacitySource;
  delete config.projects.example.operatingRules;
  delete config.projects.example.workflow;
  delete config.projects.example.operational;
  delete config.projects.example.capacity.throttle;
}
