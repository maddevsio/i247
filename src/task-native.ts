import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FactoryConfig } from './config.js';
import { requireNativeIssueType } from './native-admission.js';
import { nativeCatalog, nativeType, nativeOption } from './native-catalog.js';
import { readNativeIssue } from './native-read.js';
import { planNative, requireCatalogPlan, type NativeIntent } from './native-plan.js';
import { migrationGraph, resolveNativeReference } from './metadata-graph.js';
import { digest } from './github-requirements.js';
import { saveMigrationPlan, loadMigrationPlan, executeMigration } from './metadata-journal.js';
import { priorityOptions } from './native-priority.js';
import { references } from './task-template.js';
import { VerbRefusal } from './verb-refusal.js';

/** Explicit switches are the only relationship input; omission preserves existing native values. */
export function taskNativeIntent(repository: string, values: Record<string, string | boolean | undefined>, priorities: FactoryConfig['projects'][string]['priorities'], creating: boolean): NativeIntent {
  const intent: NativeIntent = {};
  for (const [key, field] of [['parent', 'parent'], ['depends', 'blockedBy'], ['blocks', 'blocking']] as const) {
    if (values[key] === undefined && !creating) continue;
    if (values[key] !== undefined && typeof values[key] !== 'string') throw new VerbRefusal('Native relationship switches require text references');
    const label = { parent: 'Parent', depends: 'Depends on', blocks: 'Blocks' }[key];
    const numbers = references(values[key] === '—' ? undefined : values[key] as string | undefined, label);
    const resolved = numbers.map(number => readNativeIssue(repository, number));
    if (field === 'parent') intent.parent = resolved[0] ?? null;
    else intent[field] = resolved;
  }
  if (values.priority !== undefined) {
    const options = priorityOptions(priorities);
    const name = String(values.priority);
    if (!Object.hasOwn(options, name)) throw new VerbRefusal('Unknown configured task priority');
    intent.priority = options[name];
  }
  if (values.type !== undefined || creating) intent.type = requestedNativeType(values.type);
  return intent;
}

/** Reuse the durable native journal for task publication; never re-plan an uncertain write. */
export function publishTaskNative(project: FactoryConfig['projects'][string], number: number, intent: NativeIntent, requestId: string, session: string) {
  const repository = project.githubReadiness!.repository;
  const path = join(project.root, '.state', 'native-metadata', digest({ repository, requestId }) + '.json');
  let manifest;
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    manifest = loadMigrationPlan(path, saved.digest);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const current = readNativeIssue(repository, number);
    const catalog = nativeCatalog(repository);
    const operations = planNative(current, intent, catalog);
    const refs = [intent.parent, ...intent.blockedBy ?? [], ...intent.blocking ?? []].filter(ref => ref !== null && ref !== undefined);
    const graph = migrationGraph([current, ...refs.map(resolveNativeReference)], operations);
    const targets = Object.fromEntries(graph.map(issue => [issue.id, { repository: issue.url.slice('https://github.com/'.length).split('/issues/')[0], number: issue.number }]));
    manifest = { version: 1 as const, repository, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project.root, encoding: 'utf8' }).trim(), configDigest: digest({ issue: number, intent: taskNativeKey(intent) }), catalogDigest: digest(catalog), operations, items: [], targets };
    saveMigrationPlan(path, manifest);
  }
  if (manifest.repository !== repository || manifest.configDigest !== digest({ issue: number, intent: taskNativeKey(intent) })) throw new VerbRefusal('Task native intent changed; reconcile before retry');
  const catalog = nativeCatalog(repository);
  if (manifest.catalogDigest !== digest(catalog)) throw new VerbRefusal('Native field/type definitions changed since planning; reconcile before retry');
  requireCatalogPlan(manifest.operations, catalog);
  return executeMigration(path + '.journal', manifest, session);
}

export function taskNativeKey(intent: NativeIntent) {
  return { priority: intent.priority, type: intent.type, parent: intent.parent === undefined ? undefined : intent.parent?.id ?? null,
    blockedBy: intent.blockedBy?.map(ref => ref.id).sort(), blocking: intent.blocking?.map(ref => ref.id).sort() };
}

/** Prepare all native facts before the caller persists its first publication boundary. */
export function prepareTaskNative(project: FactoryConfig['projects'][string], values: Record<string, string | boolean | undefined>, number?: number) {
  const repository = project.githubReadiness!.repository;
  const intent = taskNativeIntent(repository, values, project.priorities, number === undefined);
  const catalog = nativeCatalog(repository);
  if (intent.type) nativeType(catalog, intent.type);
  if (intent.priority) nativeOption(catalog, intent.priority);
  const current = number === undefined ? null : readNativeIssue(repository, number);
  if (current && intent.type === undefined) requireNativeIssueType(current);
  if (!current) assertCreationDependencies(intent);
  const dependencies = current ? intent.blockedBy ?? current.blockedBy.nodes : intent.blockedBy!;
  return { intent, changes: current ? planNative(current, intent, catalog) : [],
    ready: dependencies.every(issue => issue.state === 'CLOSED') };
}

export function taskAdmissionLabels(project: FactoryConfig['projects'][string], number: number, labels: { name: string }[], requestedState: string) {
  const native = readNativeIssue(project.githubReadiness!.repository, number);
  requireNativeIssueType(native);
  const policy = project.policy;
  const ready = native.blockedBy.nodes.every(issue => issue.state === 'CLOSED');
  const desired = requestedState === 'backlog' ? policy.taskBacklogLabel : ready ? policy.taskReadyLabel : policy.taskWaitingLabel;
  const managed = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel].map(name => name.toLowerCase());
  return [...labels.map(label => label.name).filter(name => !managed.includes(name.toLowerCase())), desired];
}

function assertCreationDependencies(intent: NativeIntent) {
  const blocked = new Set(intent.blocking?.map(reference => reference.id));
  const visited = new Set<string>();
  const pending = [...intent.blockedBy!];
  for (const reference of pending) {
    if (blocked.has(reference.id)) throw new VerbRefusal('New task dependencies would create a cycle');
    if (visited.has(reference.id)) continue;
    visited.add(reference.id);
    pending.push(...resolveNativeReference(reference).blockedBy.nodes);
  }
}

function requestedNativeType(value: string | boolean | undefined) {
  if (value === undefined) return 'Task';
  if (typeof value !== 'string' || !value.trim()) throw new VerbRefusal('ISSUE_TYPE must name an enabled native issue type');
  return value;
}
