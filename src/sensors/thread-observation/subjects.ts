import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding, requireSessionPlacement, sessionBindingKey } from '../../config/state/bindings.js';
import { coreStore } from '../../config/state/core-store.js';

/** Select configured semantic subjects; placement never creates identity or authority. */
export function observationSubjects(config: FactoryConfig) {
  const coordinator = config.topology.coordinator;
  const workers = config.sensors?.['thread-observation']?.threadObservation?.workerRoles ?? [];
  const roles = [...new Set([coordinator, ...workers.filter(role => Object.hasOwn(config.topology.actors, role)
    && config.topology.actors[role].placement === 'delegate' && config.topology.actors[role].parent === coordinator), ...Object.keys(config.topology.actors).filter(role => role !== coordinator
    && config.topology.actors[role].placement === 'standalone' && config.roles[role].permissions.includes('supervision.read'))])];
  return roles.flatMap(role => {
    const placement = config.topology.actors[role];
    if (placement.placement === 'standalone') return [{ role, key: role, placement, recipientRole: null, recipientThreadId: null, binding: resolveBinding(config, role) }];
    let bindings;
    try { bindings = coreStore(config).read()?.bindings ?? {}; }
    catch { return []; }
    return Object.entries(bindings).flatMap(([key, record]) => {
      const receipt = record.placement;
      if (receipt?.kind !== 'delegate' || receipt.role !== role || record.status !== 'registered'
        || key !== sessionBindingKey(role, record.threadId, receipt.task)) return [];
      try { requireSessionPlacement(config, { role, sessionId: record.threadId }, receipt.task); }
      catch { return []; }
      return [{ role, key, placement, recipientRole: receipt.parentRole as string | null, recipientThreadId: receipt.parentThreadId as string | null, binding: resolveBinding(config, key) }];
    });
  });
}

export function observationAudience(config: FactoryConfig, audience: string[]) {
  return audience.filter(role => Object.hasOwn(config.topology.actors, role)
    && config.topology.actors[role].placement === 'standalone');
}
