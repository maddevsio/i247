import type { FactoryConfig } from '../config/config.js';

/** Submission authority selects worker names even when a topology renames them. */
export function submissionRoles(config: FactoryConfig) {
  return Object.entries(config.roles).filter(([, role]) => role.permissions.includes('work.submit')).map(([name]) => name).join(', ');
}
