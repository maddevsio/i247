import { z } from 'zod';

const roleId = z.string().regex(/^[a-z][a-z0-9_-]*$/);

/** Compatibility projections are derived from the role graph, never independent selectors. */
export const compatibilityProjectionSchema = z.strictObject({
  coordinator: roleId.optional().describe('Optional compatibility projection; must match the role marked coordinating, never an independent selector.'),
  entrypoint: roleId.optional().describe('Optional resolved projection; must match the role marked entrypoint.'),
});

/** Canonical serialized placement fields; graph semantics belong to validateExecutionTopology. */
export const executionTopologySchema = z.union([
  compatibilityProjectionSchema.extend({
    roles: z.record(roleId, z.strictObject({
      placement: z.enum(['standalone', 'delegate']).describe('Host execution placement; grants no permissions.'),
      parent: roleId.optional().describe('Configured parent role for delegate placement only.'),
      coordinating: z.boolean().optional().describe('Explicit semantic coordinating responsibility; select exactly one role.'),
      entrypoint: z.boolean().optional().describe('Preferred standalone cold-start entrypoint; select exactly one role.'),
    })).describe('One placement for every configured role; worker instances remain task-scoped runtime bindings.'),
  }),
  compatibilityProjectionSchema.pick({ coordinator: true }).required()
    .describe('Legacy coordinator-only selector; migrate to topology.roles with explicit placements and entrypoint.'),
]).describe('Execution role graph, or legacy coordinator-only configuration pending explicit migration.');

export type ExecutionTopologyConfig = z.infer<typeof executionTopologySchema>;
