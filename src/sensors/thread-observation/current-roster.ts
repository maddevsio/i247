import type { projectBoard } from '../../board/board.js';
import type { FactoryConfig } from '../../config/config.js';
import { requireSessionPlacement, resolveBinding, sessionBindingKey } from '../../config/state/bindings.js';

export type WorkerBoard = Pick<ReturnType<typeof projectBoard>, 'tasks'>;

export function eligibleWorkerRoles(config: FactoryConfig) {
  return (config.sensors?.['thread-observation']?.threadObservation?.workerRoles ?? []).filter(role =>
    config.topology.actors[role]?.placement === 'delegate'
    && !config.roles[role].permissions.some(permission => ['supervision.read', 'task.assign'].includes(permission)));
}

/** Only current primary assignments from the caller's board establish a worker roster. */
export function currentWorkerRoster(config: FactoryConfig, board: WorkerBoard | null, deadline: number) {
  const roles = eligibleWorkerRoles(config);
  let complete = Array.isArray(board?.tasks);
  const seen = new Set<string>();
  const subjects = (board?.tasks ?? []).flatMap(({ issue, assignment }) => {
    if (!assignment?.active || !roles.includes(assignment.role)) return [];
    if (Date.now() >= deadline) { complete = false; return []; }
    const { role, sessionId } = assignment;
    const task = String(issue);
    const key = sessionBindingKey(role, sessionId, task);
    try {
      const record = requireSessionPlacement(config, { role, sessionId }, task);
      const binding = resolveBinding(config, key);
      if (record?.placement?.kind !== 'delegate' || binding.mismatch || binding.stateStatus !== 'available'
        || binding.threadId !== sessionId || binding.registered?.status !== 'registered') {
        complete = false;
        return [];
      }
      if (seen.has(sessionId)) return [];
      seen.add(sessionId);
      return [{ role, key, issue, placement: config.topology.actors[role], binding,
        recipientRole: record.placement.parentRole, recipientThreadId: record.placement.parentThreadId }];
    } catch {
      complete = false;
      return [];
    }
  });
  return { complete, subjects };
}
