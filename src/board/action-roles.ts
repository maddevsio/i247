import type { FactoryConfig } from '../config/config.js';
import { deliveryStageRoles, readWorkflow } from '../config/workflow.js';

/** Planning routes are explicit process entry actors, never topology defaults. */
export function planningRoles(config: FactoryConfig) {
  return config.workflow?.entry?.roles.join(', ') || 'Missing workflow.entry.roles; configure explicit planning actors';
}

/** Delivery routing follows the same workflow route as guarded delivery guidance. */
export function deliveryRoles(config: FactoryConfig) {
  const workflow = readWorkflow(config, config);
  return (workflow ? deliveryStageRoles(workflow) : []).join(', ') || 'Missing explicit workflow delivery route';
}

/** Submission authority selects worker names even when a topology renames them. */
export function submissionRoles(config: FactoryConfig) {
  return Object.entries(config.roles).filter(([, role]) => role.permissions.includes('work.submit')).map(([name]) => name).join(', ');
}
