import { z } from 'zod';

const roleId = z.string().regex(/^[a-z][a-z0-9_-]*$/);

/** Resolved projections support parsed-config revalidation, never independent selectors. */
export const resolvedProjectionSchema = z.strictObject({
  coordinator: roleId.optional().describe('Optional resolved projection; must match the role marked coordinating, never an independent selector.'),
  entrypoint: roleId.optional().describe('Optional resolved projection; must match the role marked entrypoint.'),
});

/** Canonical serialized placement fields; graph semantics belong to validateExecutionTopology. */
export const executionTopologySchema = resolvedProjectionSchema.extend({
    roles: z.record(roleId, z.strictObject({
      placement: z.enum(['standalone', 'delegate']).describe('Host execution placement; grants no permissions.'),
      parent: roleId.optional().describe('Configured parent role for delegate placement only.'),
      coordinating: z.boolean().optional().describe('Explicit semantic coordinating responsibility; select exactly one role.'),
      entrypoint: z.boolean().optional().describe('Preferred standalone cold-start entrypoint; select exactly one role.'),
    })).describe('Required canonical topology.roles: one placement for every configured role. Coordinator-only topology is unsupported; convert configuration explicitly. Worker instances remain task-scoped runtime bindings.'),
}).describe('Canonical execution graph and preferred cold-start entrypoint.');

export type ExecutionTopologyConfig = z.infer<typeof executionTopologySchema>;
