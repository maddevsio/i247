import type { FactoryConfig } from '../../../src/config/config.js';

export function sourcesConfiguration(config: FactoryConfig) {
  // Unit scenarios opt into controlled sources instead of the machine's live Fleet.
  delete config.githubReadiness!.stateLabels;
  delete config.githubReadiness!.issueStateLabels;
  delete config.capacitySource;
}
