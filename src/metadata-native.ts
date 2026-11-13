import { z } from 'zod';
import { nativeTarget, type NativeOperation, type NativePlan } from './native-plan.js';
import { readNativeIssue } from './native-read.js';
import type { NativeIssue } from './native-schema.js';
import { VerbRefusal } from './verb-refusal.js';

const scalar = z.string().nullable();
const facts = z.object({ id: z.string(), priority: scalar, type: scalar, parent: scalar, blockedBy: z.array(z.string()), blocking: z.array(z.string()) });
export const migrationNativeSchema = z.object({ field: z.string(), issues: z.array(z.object({ before: facts, after: facts })) });
type Facts = z.infer<typeof facts>;
type ObservedPlan = NativePlan & { native: z.infer<typeof migrationNativeSchema> };

/** Approval includes retained native facts, even when no mutation is necessary. */
export function migrationNativeFacts(issues: NativeIssue[], operations: NativeOperation[], field: string) {
  const before = issues.map(issue => observeFacts(issue, field));
  const after = new Map(before.map(issue => [issue.id, structuredClone(issue)]));
  for (const operation of operations) {
    const issue = after.get(operation.issue)!;
    if (operation.kind !== 'dependency') issue[operation.kind] = operation.to;
    else {
      // The migration unions dependencies; it never removes pre-existing edges.
      issue.blockedBy = [...new Set([...issue.blockedBy, operation.to!])].sort();
      const peer = after.get(operation.to!)!;
      peer.blocking = [...new Set([...peer.blocking, issue.id])].sort();
    }
  }
  return { field, issues: before.map(issue => ({ before: issue, after: after.get(issue.id)! })) };
}

function observeFacts(issue: NativeIssue, field: string): Facts {
  return { id: issue.id, priority: issue.issueFieldValues.nodes.find(value => value.field?.id === field)?.optionId ?? null,
    type: issue.issueType?.id ?? null, parent: issue.parent?.id ?? null,
    blockedBy: issue.blockedBy.nodes.map(peer => peer.id).sort(), blocking: issue.blocking.nodes.map(peer => peer.id).sort() };
}

/** Progress may differ only where the approved operations change a fact. No-op facts remain fixed. */
export function verifyMigrationNative(plan: ObservedPlan, phase: 'progress' | 'before' | 'after', issueId?: string) {
  for (const expected of plan.native.issues.filter(item => issueId === undefined || item.before.id === issueId)) {
    const target = nativeTarget(plan, expected.before.id);
    const actual = observeFacts(readNativeIssue(target.repository, target.number), plan.native.field);
    const matches = phase === 'progress' ? matchesProgress(actual, expected.before, expected.after) : JSON.stringify(actual) === JSON.stringify(expected[phase]);
    if (!matches) throw new VerbRefusal('Migration approved native facts drifted; reconcile before cleanup or claiming completion');
  }
}

function matchesProgress(actual: Facts, before: Facts, after: Facts) {
  if (actual.id !== before.id) return false;
  for (const key of ['priority', 'type', 'parent'] as const) {
    if (![before[key], after[key]].includes(actual[key])) return false;
  }
  for (const key of ['blockedBy', 'blocking'] as const) {
    const allowed = new Set([...before[key], ...after[key]]);
    if (actual[key].some(id => !allowed.has(id)) || before[key].some(id => !actual[key].includes(id))) return false;
  }
  return true;
}
