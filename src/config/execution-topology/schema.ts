import { z } from 'zod';

const roleId = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const actor = z.strictObject({
  placement: z.enum(['standalone', 'delegate']).describe('Host execution placement; grants no permissions.'),
  parent: roleId.optional().describe('Configured parent role for delegate placement only.'),
});

/** One actor per configured role ID; selectors have one canonical source each. */
export const executionTopologySchema = z.strictObject({
  actors: z.record(roleId, actor).describe('Legacy actor placement and parent for each role. May be omitted for T3 management.'),
  entrypoint: roleId.describe('Supervisor role for T3 management or preferred standalone role for legacy startup.'),
}).describe('Canonical execution graph and preferred cold-start entrypoint.');

export type ExecutionTopologyConfig = z.infer<typeof executionTopologySchema>;
