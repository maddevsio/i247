import { runtime, scope } from './v9/shared.ts';

export const candidateReceipt = Schema.Struct({ pr: Schema.Number, head: Schema.String, repository: Schema.String });

export function guardedDelivery(step: string, paths: typeof runtime.Type, assignment: typeof scope.Type,
  candidate: typeof candidateReceipt.Type, role: string, coordinator: T3Thread) {
  return T3.step(step, {
    returns: Schema.Struct({ head: Schema.String, merged: Schema.Boolean, closed: Schema.Boolean }),
  }, Effect.tryPromise(async () => {
    return executeDelivery(paths, assignment, candidate, role, coordinator);
  }));
}

export function attemptQueuedDelivery(step: string, paths: typeof runtime.Type, assignment: typeof scope.Type,
  candidate: typeof candidateReceipt.Type, role: string, coordinator: T3Thread) {
  return T3.step(step, { returns: Schema.NullOr(Schema.String) }, Effect.tryPromise(async () => {
    try {
      await executeDelivery(paths, assignment, candidate, role, coordinator);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Guarded delivery failed';
    }
  }));
}

async function executeDelivery(paths: typeof runtime.Type, assignment: typeof scope.Type, candidate: typeof candidateReceipt.Type, role: string, coordinator: T3Thread) {
  const source = new URL('../delivery/workflow-delivery.js', paths.runtimeRoot);
  const { deliverAssignedWorkflowTask } = await import(source.href) as typeof import('../src/delivery/workflow-delivery.js');
  return deliverAssignedWorkflowTask(paths.configPath, { role, sessionId: coordinator.threadId }, assignment, candidate);
}
