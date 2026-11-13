import { z } from 'zod';
import { digest } from './github-requirements.js';
import { requireMigrationBodyWritable } from './metadata-authority.js';
import type { MigrationSource } from './metadata-source.js';
import { legacyMetadata } from './metadata-legacy.js';
import * as migrationNative from './metadata-native.js';
import * as nativePlans from './native-plan.js';
import { nativeGraph } from './native-graph.js';
import type { NativeIssue } from './native-schema.js';
import { readNativeIssue, nativePriority } from './native-read.js';
import { nativeCatalog, nativeOption } from './native-catalog.js';
import { VerbRefusal } from './verb-refusal.js';

const migrationItem = z.object({ number: z.number().int().positive(), id: z.string(), beforeBody: z.string(), afterBody: z.string(), beforeLabels: z.array(z.object({ id: z.string(), name: z.string() })), removeLabels: z.array(z.string()) });
export const migrationManifest = nativePlans.nativePlanSchema.extend({ items: z.array(migrationItem), native: migrationNative.migrationNativeSchema });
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
  const graph = nativeGraph([...issues.values()], unique);
  const targets = Object.fromEntries(graph.map(issue => [issue.id, { repository: issue.url.slice('https://github.com/'.length).split('/issues/')[0], number: issue.number }]));
  const native = migrationNative.migrationNativeFacts(graph, unique, catalog.field.id);
  return migrationManifest.parse({ version: 1, repository, revision, configDigest, catalogDigest: digest(catalog), operations: unique, items, targets, native });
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
