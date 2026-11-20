import type { ExecutionTopologyInput } from '../../../src/config/execution-topology/validate.js';

export function observerTopology(entrypoint = 'observer'): ExecutionTopologyInput {
  return {
    configuredRoles: ['observer', 'planner', 'builder', 'reviewer'],
    actors: {
      observer: { placement: 'standalone' },
      planner: { placement: 'standalone' },
      builder: { placement: 'delegate', parent: 'planner' },
      reviewer: { placement: 'delegate', parent: 'planner' },
    },
    entrypoint,
  };
}
