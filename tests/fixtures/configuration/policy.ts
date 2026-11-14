import type { FactoryConfig } from '../../../src/config/config.js';
import { defaultPolicy } from '../../../src/config/policy.js';

export function policyConfiguration(config: FactoryConfig) {
  // Generic scenarios keep schema defaults independent of the installation policy.
  config.policy = { ...defaultPolicy };
  config.projects.example.policy = { ...defaultPolicy };
}
