import { z } from 'zod';

const id = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const text = z.string().trim().min(1);
const criterion = z.string().regex(/^[A-Z][A-Z0-9-]+$/);

/** Descriptive process only; conditions are guidance, never executable expressions. */
export const workflowSchema = z.strictObject({
  entry: z.strictObject({
    roles: z.array(id).min(1).describe('Configured roles that start the process on behalf of the owner.'),
    method: text.describe('How work starts and reaches the coordinator; descriptive guidance.'),
    startsWith: z.record(id, id).optional().describe('Optional task-type to starting stage guidance; omitted types use initial.'),
  }).optional().describe('Factory entry point before task assignment; descriptive, not an additional admission gate.'),
  initial: id.describe('Stage at which an assigned task starts.'),
  stages: z.record(id, z.strictObject({
    owner: z.union([
      z.strictObject({ roles: z.array(id).min(1).refine(roles => new Set(roles).size === roles.length, 'Stage owner roles must be unique').describe('Configured role IDs owning the stage.') }),
      z.strictObject({ decision: id.describe('Existing githubReadiness.decisions key; supplies roles and criterion.') }),
    ]).describe('Stage ownership references existing configuration.'),
    entry: z.array(text).min(1).describe('All entry conditions, as human-readable guidance.'),
    output: text.describe('Expected stage result, including non-criterion outputs such as delivery.'),
    criteria: z.array(criterion).default([]).describe('Existing taskDefaults.outcomes IDs; decision owners inherit their criterion.'),
    requires: z.array(criterion).refine(rows => new Set(rows).size === rows.length, 'Stage prerequisites must be unique').optional().describe('Outcome IDs required before entering this stage; omitted uses preceding stages.'),
    terminal: z.boolean().default(false).describe('Whether this stage ends the process.'),
    transitions: z.array(z.strictObject({ to: id.describe('Destination stage ID.'), when: text.describe('Condition permitting this transition.') })).default([]).describe('Allowed forward and return paths.'),
  })).refine(stages => Object.keys(stages).length > 0, 'At least one workflow stage is required'),
}).describe('Workflow stages and transitions; tools use referenced evidence for hints and admission, while condition text remains guidance.');
