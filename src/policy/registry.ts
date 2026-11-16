import { z } from 'zod';
import { rankedPriorities } from '../task/task-priority.js';
import { deliveryBatchSchema } from '../config/delivery-config.js';
import type { Unit } from './unit.js';

const count = z.number().int().min(2);
const both = (verbs?: string[]): Unit['deliver'] => [{ point: 'briefing' }, { point: 'turn', verbs }];
/** Definitions are plain objects; owning config fields remain the only value source. */
export const policyRegistry: Unit[] = [
  { id: 'delivery-batching', version: 1, kind: 'rule', applies: { audience: 'coordination' }, deliver: both(['deliver-queue', 'board', 'task-assign']),
    params: { max: { schema: z.number().int().positive(), fromConfig: project => project.delivery?.batch?.max ?? deliveryBatchSchema.parse({}).max } },
    render: p => `delivery-batching: deliver decided PRs promptly through deliver-queue, up to ${p.max} per candidate CI; do not wait for unrelated tasks.` },
  { id: 'host-load-launch', version: 1, kind: 'sensor', applies: { audience: 'coordination' }, deliver: both(['task-assign', 'board']),
    params: { thresholds: { schema: z.array(z.object({ path: z.string(), above: z.number() })), fromConfig: project => project.sensors?.['host-load']?.thresholds ?? [] } },
    render: p => `host-load-launch: read current host load before launch; ${(p.thresholds as { path: string; above: number }[]).map(t => `${t.path} above ${t.above}`).join(', ') || 'threshold unknown'}; advisory only.` },
  { id: 'bundle-small-tasks', version: 1, kind: 'rule', applies: { audience: 'supervision' }, deliver: both(['task-new', 'board']),
    params: { minBundle: { schema: count, default: 2 }, maxBundle: { schema: count, default: 5 } }, claim: { lower: 'minBundle', upper: 'maxBundle' },
    render: p => `bundle-small-tasks: consider ${p.minBundle}–${p.maxBundle} related small tasks in one task/PR; keep one commit per original and bundled-into references; close originals on delivery.` },
  { id: 'steer-only-urgent', version: 1, kind: 'rule', applies: {}, deliver: both(['task-assign', 'board', 'task-new']),
    params: { priorities: { schema: z.array(z.string()), fromConfig: project => rankedPriorities(project.priorities).filter(p => p.urgentMessages).map(p => p.name) } },
    claim: { scope: {}, action: 'steer-nonurgent', effect: 'forbidden' },
    render: p => `steer-only-urgent: queue running threads; steer only for owner stop, stop harm, time-critical correction, unloading a clogged recipient queue${(p.priorities as string[]).length ? `, or messages assigning, unblocking or reporting on tasks with configured priorities ${(p.priorities as string[]).join(', ')}` : ''}; steer interrupts in-flight tool calls.` },
  { id: 'ci-dispatch-before-wait', version: 1, kind: 'rule', applies: {}, deliver: both(['ci-status', 'ci-dispatch']), params: {},
    claim: { scope: {}, action: 'dispatch-when-ci-status-suggests', effect: 'required' },
    render: (_params, context) => context.decision
      ? 'ci-dispatch-before-wait: Reuse exact-SHA CI at its configured stage; follow task-status prerequisites for your decision.'
      : `ci-dispatch-before-wait: ${context.submitting ? 'Push; ' : ''}follow ci-status prerequisites and dispatch once if suggested before waiting for exact-SHA CI; status reads do not start CI.` },
];
