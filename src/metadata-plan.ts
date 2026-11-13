import { requireMigrationBodyWritable } from './metadata-authority.js';
import { migrationGraph } from './metadata-graph.js';
import { digest } from './github-requirements.js';
import { z } from 'zod';
import { legacyMetadata } from './metadata-legacy.js';
import * as nativePlans from './native-plan.js';
import { readNativeIssue, nativePriority } from './native-read.js';
import { nativeCatalog, nativeOption } from './native-catalog.js';
import type { NativeIssue } from './native-schema.js';
import type { MigrationSource } from './metadata-source.js';
import { VerbRefusal } from './verb-refusal.js';

export const migrationOperation = z.object({ kind: z.enum(['priority', 'type', 'parent', 'dependency']), issue: z.string(), from: z.string().nullable(), to: z.string().nullable(), field: z.string().optional() }).refine(operation => operation.from !== operation.to && (!['parent', 'dependency'].includes(operation.kind) || (operation.from === null) !== (operation.to === null)) && (operation.kind !== 'priority' || Boolean(operation.field)), 'Invalid native migration operation');
export const migrationItem = z.object({ number: z.number().int().positive(), id: z.string(), beforeBody: z.string(), afterBody: z.string(), beforeLabels: z.array(z.object({ id: z.string(), name: z.string() })), removeLabels: z.array(z.string()) });
export const migrationManifest = z.object({ version: z.literal(1), repository: z.string(), revision: z.string().regex(/^[a-f0-9]{40}$/), configDigest: z.string(), catalogDigest: z.string(), operations: z.array(migrationOperation), items: z.array(migrationItem), targets: z.record(z.string(), z.object({ repository: z.string(), number: z.number().int().positive() })) });
export type MigrationManifest = z.infer<typeof migrationManifest>;

/** Planning resolves all references first. No source cleanup is planned before conflicts are checked. */
export function planMigration(repository: string, revision: string, configDigest: string, sources: MigrationSource[], options: Record<string, string>, observed: NativeIssue[] = []) {
  const catalog = nativeCatalog(repository);
  for (const option of Object.values(options)) nativeOption(catalog, option);
  const issues = new Map<number, NativeIssue>(observed.map(issue => [issue.number, issue]));
  const observe = (number: number) => {
    if (!issues.has(number)) issues.set(number, readNativeIssue(repository, number));
    return issues.get(number)!;
  };
  const operations: nativePlans.NativeOperation[] = [];
  const items: MigrationManifest['items'] = [];
  for (const source of sources) {
    const legacy = legacyMetadata(source.body ?? '', source.labels.nodes.map(label => label.name));
    const issue = observe(source.number);
    if (source.id !== issue.id || issue.state !== 'OPEN') throw new VerbRefusal('Migration source identity or state changed');
    const intent = migrationIntent(issue, legacy, options, observe, catalog.field.id);
    const delta = nativePlans.planNative(issue, intent, catalog);
    if (delta.length || legacy.body !== (source.body ?? '') || legacy.removeLabels.length) requireMigrationBodyWritable(source.body ?? '', issue.url);
    operations.push(...delta);
    items.push({ number: source.number, id: source.id, beforeBody: source.body ?? '', afterBody: legacy.body, beforeLabels: source.labels.nodes, removeLabels: legacy.removeLabels });
  }
  const unique = nativePlans.orderNativeOperations([...new Map(operations.map(operation => [JSON.stringify(operation), operation])).values()]);
  const graph = migrationGraph([...issues.values()], unique);
  const targets = Object.fromEntries(graph.map(issue => [issue.id, { repository: issue.url.slice('https://github.com/'.length).split('/issues/')[0], number: issue.number }]));
  return migrationManifest.parse({ version: 1, repository, revision, configDigest, catalogDigest: digest(catalog), operations: unique, items, targets });
}

function migrationIntent(issue: NativeIssue, legacy: ReturnType<typeof legacyMetadata>, options: Record<string, string>, observe: (number: number) => NativeIssue, fieldId: string) {
  const priority = migrationPriority(legacy.priority, options);
  const currentPriority = nativePriority(issue, fieldId);
  if (currentPriority !== null && !Object.values(options).includes(currentPriority)) throw new VerbRefusal('Migration native priority has no configured mapping');
  if (priority && currentPriority !== null && currentPriority !== priority) throw new VerbRefusal('Migration native/legacy priority conflict');
  if (legacy.type && issue.issueType && issue.issueType.name !== legacy.type) throw new VerbRefusal('Migration native/legacy type conflict');
  const links = legacy.links;
  const parent = links?.[0][0] ? observe(links[0][0]) : undefined;
  if (parent && issue.parent && issue.parent.id !== parent.id) throw new VerbRefusal('Migration native/legacy parent conflict');
  const union = (current: NativeIssue['blockedBy']['nodes'], numbers: number[]) => [...new Map([...current, ...numbers.map(observe)].map(value => [value.id, value])).values()];
  return { priority, type: legacy.type, parent,
    ...(links ? { blockedBy: union(issue.blockedBy.nodes, links[1]), blocking: union(issue.blocking.nodes, links[2]) } : {}) };
}

function migrationPriority(name: string | undefined, options: Record<string, string>) {
  if (name === undefined) return undefined;
  if (!Object.hasOwn(options, name)) throw new VerbRefusal('Migration priority has no configured native option');
  return options[name];
}
