import { z } from 'zod';

const roleId = z.string().regex(/^[a-z][a-z0-9_-]*$/);
export const rolePlacement = {
  placement: z.enum(['standalone', 'delegate']).describe('Host execution placement; grants no permissions.'),
  parent: roleId.optional().describe('Configured parent role for delegate placement only.'),
};
const actor = z.strictObject(rolePlacement);

/** One actor per configured role ID; selectors have one canonical source each. */
export const executionTopologySchema = z.strictObject({
  actors: z.record(roleId, actor).optional().describe('Legacy role placements; use placement and parent under each role in new files.'),
  entrypoint: roleId.describe('Single preferred cold-start selector, referencing a standalone actor.'),
}).describe('Canonical execution graph and preferred cold-start entrypoint.');

export type ExecutionTopologyConfig = z.infer<typeof executionTopologySchema>;
