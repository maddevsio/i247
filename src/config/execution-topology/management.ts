import type { FactoryConfig } from '../config.js';

export function managesTaskScopedRoles(config: FactoryConfig, roleId: string): boolean {
  return config.roles[roleId].permissions.includes('task.assign') &&
    Object.values(config.topology.actors).some(actor => actor.placement === 'delegate' && actor.parent === roleId);
}
