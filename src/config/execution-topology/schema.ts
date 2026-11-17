import { z } from 'zod';

const roleId = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const actor = z.strictObject({
  placement: z.enum(['standalone', 'delegate']).describe('Host execution placement; grants no permissions.'),
  parent: roleId.optional().describe('Configured parent role for delegate placement only.'),
});

/** One actor per configured role ID; selectors have one canonical source each. */
export const executionTopologySchema = z.strictObject({
  actors: z.record(roleId, actor).describe('Required canonical topology.actors: one placement for every configured role; actor fields are placement and parent only.'),
  coordinator: roleId.describe('Single semantic coordinator selector, referencing a configured actor; grants no authority.'),
  entrypoint: roleId.describe('Single preferred cold-start selector, referencing a standalone actor.'),
}).describe('Canonical execution graph and preferred cold-start entrypoint.');

export type ExecutionTopologyConfig = z.infer<typeof executionTopologySchema>;
