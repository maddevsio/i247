import type { Capability, FactoryConfig } from '../config/config.js';
import { deliveryStageRoles, readWorkflow } from '../config/workflow.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Resolve declarative owners, retaining permission-based selection for legacy workflows. */
export function workflowRole(config: FactoryConfig, capability: Extract<Capability, 'task.assign' | 'work.submit' | 'delivery.execute'>) {
  const workflow = config.workflow;
  if (workflow?.management) {
    if (capability === 'task.assign') return workflow.entry!.roles[0];
    const model = readWorkflow(config, config)!;
    if (capability === 'work.submit') return model.stages[model.initial].roles[0];
    return deliveryStageRoles(model)[0];
  }
  const roles = Object.keys(config.roles).filter(role => config.roles[role].permissions.includes(capability));
  if (roles.length !== 1) throw new VerbRefusal(`The workflow requires one configured role with ${capability}.`);
  return roles[0];
}
