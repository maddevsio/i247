import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import type { NativeIssue, NativeReference } from './native-schema.js';
import { nativePriority } from './native-read.js';
import { nativeOption, nativeType, type nativeCatalog } from './native-catalog.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';

export type NativeIntent = {
  priority?: string | null; type?: string | null; parent?: NativeReference | null;
  blockedBy?: NativeReference[]; blocking?: NativeReference[];
};
export type NativeOperation = { kind: 'priority' | 'type' | 'parent' | 'dependency'; issue: string; from: string | null; to: string | null; field?: string };
const operationSchema = z.object({ kind: z.enum(['priority', 'type', 'parent', 'dependency']), issue: z.string(), from: z.string().nullable(), to: z.string().nullable(), field: z.string().optional() }).refine(operation => operation.from !== operation.to && (!['parent', 'dependency'].includes(operation.kind) || (operation.from === null) !== (operation.to === null)) && (operation.kind !== 'priority' || Boolean(operation.field)), 'Invalid native operation');
export const nativePlanSchema = z.object({ version: z.literal(1), repository: z.string(), revision: commitShaSchema, configDigest: z.string(), catalogDigest: z.string(), operations: z.array(operationSchema), targets: z.record(z.string(), z.object({ repository: z.string(), number: githubNumberSchema })) });
export type NativePlan = z.infer<typeof nativePlanSchema>;

export function nativeTarget(plan: NativePlan, issue: string) {
  const target = plan.targets[issue];
  if (!target) throw new VerbRefusal('Native operation target missing from approved plan');
  return target;
}

/** A pure deterministic delta. Omitted properties preserve; explicit null/[] clear. */
export function planNative(issue: NativeIssue, intent: NativeIntent, catalog: ReturnType<typeof nativeCatalog>): NativeOperation[] {
  const operations: NativeOperation[] = [];
  scalarDelta(operations, issue, intent, catalog);
  parentDelta(operations, issue, intent);
  if (intent.blockedBy !== undefined) edgeDelta(operations, issue, intent.blockedBy, false);
  if (intent.blocking !== undefined) edgeDelta(operations, issue, intent.blocking, true);
  return orderNativeOperations(operations);
}

function edgeDelta(operations: NativeOperation[], issue: NativeIssue, desired: NativeReference[], inverse: boolean) {
  const ids = desired.map(value => value.id);
  if (ids.includes(issue.id) || new Set(ids).size !== ids.length) throw new VerbRefusal('Self or duplicate issue dependency');
  const current = (inverse ? issue.blocking : issue.blockedBy).nodes.map(value => value.id);
  for (const id of current.filter(id => !ids.includes(id))) operations.push({ kind: 'dependency', issue: inverse ? id : issue.id, from: inverse ? issue.id : id, to: null });
  for (const id of ids.filter(id => !current.includes(id))) operations.push({ kind: 'dependency', issue: inverse ? id : issue.id, from: null, to: inverse ? issue.id : id });
}

function scalarDelta(operations: NativeOperation[], issue: NativeIssue, intent: NativeIntent, catalog: ReturnType<typeof nativeCatalog>) {
  if (intent.priority !== undefined) {
    nativePriority(issue, catalog.field.id);
    const current = issue.issueFieldValues.nodes.find(value => value.field?.id === catalog.field.id)?.optionId ?? null;
    const target = intent.priority === null ? null : nativeOption(catalog, intent.priority);
    if (current !== target) operations.push({ kind: 'priority', issue: issue.id, field: catalog.field.id, from: current, to: target });
  }
  if (intent.type === undefined) return;
  const target = intent.type === null ? null : nativeType(catalog, intent.type);
  if (issue.issueType?.id !== target && (issue.issueType !== null || target !== null)) operations.push({ kind: 'type', issue: issue.id, from: issue.issueType?.id ?? null, to: target });
}

function parentDelta(operations: NativeOperation[], issue: NativeIssue, intent: NativeIntent) {
  if (intent.parent === undefined) {
    return;
  }

  if (intent.parent?.id === issue.id) throw new VerbRefusal('An issue cannot parent itself');
  const current = issue.parent?.id ?? null;
  const target = intent.parent?.id ?? null;
  if (current === target) {
    return;
  }

  if (current) operations.push({ kind: 'parent', issue: issue.id, from: current, to: null });
  if (target) operations.push({ kind: 'parent', issue: issue.id, from: null, to: target });
}

/** Remove obsolete edges before additions; hierarchy precedes dependencies, then scalar fields. */
function orderNativeOperations(operations: NativeOperation[]) {
  const phase = (operation: NativeOperation) => {
    if ((operation.kind === 'parent' || operation.kind === 'dependency') && operation.to === null) return 0;
    return { parent: 1, dependency: 2, priority: 3, type: 3 }[operation.kind];
  };
  return [...operations].sort((a, b) => phase(a) - phase(b));
}

/** Plan payloads cannot expand native writes to Effort, dates or foreign type definitions. */
export function requireCatalogPlan(operations: NativeOperation[], catalog: ReturnType<typeof nativeCatalog>) {
  for (const operation of operations) {
    if (operation.kind === 'priority' && (operation.field !== catalog.field.id || operation.to !== null && !catalog.field.options.some(option => option.id === operation.to))) throw new VerbRefusal('Native mutation outside the configured Priority field/options');
    if (operation.kind === 'type' && operation.to !== null && !catalog.types.some(type => type.id === operation.to)) throw new VerbRefusal('Native mutation uses an unavailable issue type');
  }
}
