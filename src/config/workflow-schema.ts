import { z } from 'zod';
import { durationMilliseconds } from './workflow-durations.js';

const id = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const text = z.string().trim().min(1);
const criterion = z.string().regex(/^[A-Z][A-Z0-9-]+$/);

const duration = z.string().refine(value => durationMilliseconds(value) > 0, 'Use a positive duration such as 5m');
const schedule = z.strictObject({
  every: duration,
  run: id,
  session: z.enum(['managed', 'separate']),
  prompt: text.optional(),
  reportTo: id.optional(),
});

/** Workflow routes and management schedules share the project configuration. */
export const workflowSchema = z.strictObject({
  entry: z.strictObject({
    roles: z.array(id).min(1).describe('Configured roles that start the process on behalf of the owner.'),
    method: text.optional().describe('How work starts and reaches the coordinator; descriptive guidance.'),
    startsWith: z.record(id, id).optional().describe('Optional task-type to starting stage guidance; omitted types use initial.'),
  }).optional().describe('Assignment roles and optional entry guidance. Declarative management requires one assigning role.'),
  management: z.strictObject({
    entrypoint: id,
    escalations: z.strictObject({ taskBlocked: id }),
    schedules: z.record(id, schedule).default({}),
  }).optional(),
  initial: id.describe('Stage at which an assigned task starts.'),
  stages: z.record(id, z.strictObject({
    owner: z.union([
      z.strictObject({ roles: z.array(id).refine(roles => new Set(roles).size === roles.length, 'Stage owner roles must be unique').describe('Configured role IDs owning the stage.') }),
      z.strictObject({ decision: id.describe('Existing githubReadiness.decisions key; supplies roles and criterion.') }),
      z.strictObject({ check: z.literal('required-ci') }),
    ]).optional().describe('Stage ownership references existing configuration.'),
    entry: z.array(text).min(1).optional().describe('All entry conditions, as human-readable guidance.'),
    output: text.optional().describe('Expected stage result, including non-criterion outputs such as delivery.'),
    criteria: z.array(criterion).default([]).describe('Existing taskDefaults.outcomes IDs; decision owners inherit their criterion.'),
    requires: z.array(criterion).refine(rows => new Set(rows).size === rows.length, 'Stage prerequisites must be unique').optional().describe('Outcome IDs required before entering this stage; omitted uses preceding stages.'),
    terminal: z.boolean().default(false).describe('Whether this stage ends the process.'),
    transitions: z.array(z.strictObject({ to: id.describe('Destination stage ID.'), when: text.describe('Named engine outcome in declarative management, or guidance for a legacy route.') })).default([]).describe('Allowed forward and return paths.'),
  }).superRefine((stage, context) => {
    if (stage.terminal) return;
    if (!stage.owner) {
      context.addIssue({ code: 'custom', path: ['owner'], message: 'Set roles, decision or check for an executable stage' });
    } else if ('roles' in stage.owner && !stage.owner.roles.length) {
      context.addIssue({ code: 'custom', path: ['owner', 'roles'], message: 'Name at least one configured role' });
    }
  }).transform(stage => ({ ...stage, owner: stage.owner ?? { roles: [] } }))).refine(stages => Object.keys(stages).length > 0, 'At least one workflow stage is required'),
}).describe('Task stages and transitions. With management configured, named outcomes drive the executable task route.');
