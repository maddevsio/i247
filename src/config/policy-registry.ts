import communicationSchema from './communication.js';
import { z } from 'zod';
import { urgentMessagePriorities } from './task-priority.js';
import { deliveryExecution, deliveryStrategySchema } from './delivery-config.js';
import type { Unit } from './policy-unit.js';

const minimumPolicyCount = 2;
const count = z.int().min(minimumPolicyCount);
const both = (verbs?: string[]): Unit['deliver'] => [{ point: 'briefing' }, { point: 'turn', verbs }];
/** Definitions are plain objects; owning config fields remain the only value source. */
export const policyRegistry: Unit[] = [
  { id: 'message-header', version: 1, kind: 'rule', applies: {}, deliver: [{ point: 'briefing' }],
    params: { intents: { schema: communicationSchema.shape.intents, fromConfig: project => project.communication.intents } },
    render: p => {
      const i = p.intents as Record<string, string>;
      return `message-header: <alias> · <intent>: <text>. Closed intents: ${i.act} requires action by the stated trigger; ${i.ask} is a blocking question; ${i.fyi} expects no action or reply; ${i.ack} / ${i.declined}: <reason> reply to ${i.act}.`;
    } },
  { id: 'no-duplicate-notices', version: 1, kind: 'rule', applies: {}, deliver: [{ point: 'briefing' }],
    params: { fyi: { schema: z.string(), fromConfig: project => project.communication.intents.fyi } },
    render: (p, { orca }) => `no-duplicate-notices: send ${p.fyi} to the coordinator only for facts absent from tools (external blockers, environment surprises). ${orca ? 'Read published verb results with i247 task-status' : 'Published verb results arrive via T3 completion events and task-status'}; do not also message them.` },
  { id: 'delivery-batching', version: 1, kind: 'rule', applies: { audience: 'coordination' }, deliver: both(['deliver-queue', 'board', 'task-assign']),
    params: {
      strategy: { schema: deliveryStrategySchema, fromConfig: project => deliveryExecution(project.delivery).strategy },
      max: { schema: z.int().positive(), fromConfig: project => deliveryExecution(project.delivery).batchMax },
    },
    render: p => `delivery-batching: deliver decided PRs promptly through deliver-queue, ${p.strategy === 'serial' ? 'one decided PR per candidate CI (serial)' : `up to ${p.max} per candidate CI (batch)`}; do not wait for unrelated tasks.` },
  { id: 'host-load-launch', version: 1, kind: 'sensor', applies: { audience: 'coordination' }, deliver: both(['task-assign', 'board']),
    params: { thresholds: { schema: z.array(z.object({ path: z.string(), above: z.number() })), fromConfig: project => project.sensors?.['host-load']?.thresholds ?? [] } },
    render: p => `host-load-launch: read current host load before launch; ${(p.thresholds as { path: string; above: number }[]).map(t => `${t.path} above ${t.above}`).join(', ') || 'threshold unknown'}; advisory only.` },
  { id: 'bundle-small-tasks', version: 1, kind: 'rule', applies: { audience: 'supervision' }, deliver: both(['task-new', 'board']),
    params: { minBundle: { schema: count, default: 2 }, maxBundle: { schema: count, default: 5 } }, claim: { lower: 'minBundle', upper: 'maxBundle' },
    render: p => `bundle-small-tasks: consider ${p.minBundle}–${p.maxBundle} related small tasks in one task/PR; keep one commit per original and bundled-into references; close originals on delivery.` },
  { id: 'steer-only-urgent', version: 1, kind: 'rule', applies: {}, deliver: both(['task-assign', 'board', 'task-new']),
    params: { act: { schema: z.string(), fromConfig: project => project.communication.intents.act }, priorities: { schema: z.array(z.string()), fromConfig: project => urgentMessagePriorities(project.priorities) } },
    claim: { scope: {}, action: 'steer-nonurgent', effect: 'forbidden' },
    render: (p, { orca }) => `steer-only-urgent: steer only for ${p.act} on urgent tasks (${(p.priorities as string[]).join(', ') || 'none configured'}); queue everything else; steer interrupts in-flight tool calls. ${orca ? 'Inspect the native chat with Orca agent show and use --now only when steering is authorized.' : "Check the recipient's execution and queue with sense --sensor thread-observation before choosing a mode."}` },
  { id: 'ci-dispatch-before-wait', version: 1, kind: 'rule', applies: {}, deliver: both(['ci-status', 'ci-dispatch']), params: {},
    claim: { scope: {}, action: 'dispatch-when-ci-status-suggests', effect: 'required' },
    render: (_params, context) => context.decision
      ? 'ci-dispatch-before-wait: Reuse exact-SHA CI at its configured stage; follow task-status prerequisites for your decision.'
      : `ci-dispatch-before-wait: ${context.submitting ? 'Push; ' : ''}follow ci-status prerequisites and dispatch once if suggested before waiting for exact-SHA CI; status reads do not start CI.` },
];
