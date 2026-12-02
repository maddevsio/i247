import type { Capability, FactoryConfig } from '../config/config.js';
import { deliveryStageRoles, readWorkflow } from '../config/workflow.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Resolve declarative owners, retaining permission-based selection for legacy workflows. */
export function workflowRole(config: FactoryConfig, capability: Capability) {
  const workflow = config.workflow;
  if (workflow?.management) {
    if (capability === 'task.assign') return workflow.entry!.roles[0];
    if (capability === 'work.submit') {
      const owner = workflow.stages[workflow.initial].owner;
      if ('roles' in owner) return owner.roles[0];
    }
    if (capability === 'delivery.execute') return deliveryStageRoles(readWorkflow(config, config)!)[0];
  }
  const roles = Object.keys(config.roles).filter(role => config.roles[role].permissions.includes(capability));
  if (roles.length !== 1) throw new VerbRefusal(`The workflow requires one configured role with ${capability}.`);
  return roles[0];
}
