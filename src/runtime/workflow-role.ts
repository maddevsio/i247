import type { Capability, FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** A pilot workflow stage selects the single configured holder of its permission. */
export function workflowRole(config: FactoryConfig, capability: Capability) {
  const roles = Object.keys(config.roles).filter(role => config.roles[role].permissions.includes(capability));
  if (roles.length !== 1) throw new VerbRefusal(`The workflow requires one configured role with ${capability}.`);
  return roles[0];
}
