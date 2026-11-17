import { z } from 'zod';

const roleId = z.string().regex(/^[a-z][a-z0-9_-]*$/);

/** Canonical serialized placement fields; graph semantics belong to validateExecutionTopology. */
export const executionTopologySchema = z.union([
  z.strictObject({
    coordinator: roleId.optional().describe('Optional compatibility projection; must match the role marked coordinating, never an independent selector.'),
    entrypoint: roleId.optional().describe('Optional resolved projection; must match the role marked entrypoint.'),
    roles: z.record(roleId, z.strictObject({
      placement: z.enum(['standalone', 'delegate']).describe('Host execution placement; grants no permissions.'),
      parent: roleId.optional().describe('Configured parent role for delegate placement only.'),
      coordinating: z.boolean().optional().describe('Explicit semantic coordinating responsibility; select exactly one role.'),
      entrypoint: z.boolean().optional().describe('Preferred standalone cold-start entrypoint; select exactly one role.'),
    })).describe('One placement for every configured role; worker instances remain task-scoped runtime bindings.'),
  }),
  z.strictObject({ coordinator: roleId.describe('Legacy coordinator-only selector; migrate to topology.roles with explicit placements and entrypoint.') }),
]).describe('Execution role graph, or legacy coordinator-only configuration pending explicit migration.');
