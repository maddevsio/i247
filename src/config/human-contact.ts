import type { FactoryConfig } from './config.js';

/** Resolve the contact rule for a configured role; omission permits no human contact. */
export function resolveHumanContact(config: FactoryConfig, roleId: string) {
  return config.roles[roleId].human ?? 'none';
}
