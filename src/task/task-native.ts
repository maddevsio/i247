import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as nativePlans from '../native/native-plan.js';
import * as nativeRelations from '../native/native-graph.js';
import * as nativePlanStore from '../native/native-plan-store.js';
import * as nativeAdmission from '../native/native-admission.js';
import * as catalogs from '../native/native-catalog.js';
import { readNativeIssue } from '../native/native-read.js';
import * as requirements from '../github/github-requirements.js';
import type { FactoryConfig } from '../config/config.js';
import * as nativeWrites from '../native/native-write.js';
import { acquireLock } from '../runtime/node-lock.js';
import { priorityOptions } from '../native/native-priority.js';
import * as taskTemplate from './task-template.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import * as aliases from '../github/repository-alias.js';

/** Explicit switches are the only relationship input; omission preserves existing native values. */
export function taskNativeIntent(repository: string, values: Record<string, string | boolean | undefined>, priorities: FactoryConfig['projects'][string]['priorities'], creating: boolean): nativePlans.NativeIntent {
  const intent: nativePlans.NativeIntent = {};
  for (const [key, field] of [['parent', 'parent'], ['depends', 'blockedBy'], ['blocks', 'blocking']] as const) {
    if (values[key] === undefined && !creating) continue;
    if (values[key] !== undefined && typeof values[key] !== 'string') throw new VerbRefusal('Native relationship switches require text references');
    const label = { parent: 'Parent', depends: 'Depends on', blocks: 'Blocks' }[key];
    const numbers = taskTemplate.references(values[key] === '—' ? undefined : values[key] as string | undefined, label);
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
export function publishTaskNative(project: FactoryConfig['projects'][string], number: number, intent: nativePlans.NativeIntent, requestId: string, session: string) {
  const repository = project.githubReadiness!.repository;
  const path = join(project.root, '.state', 'native-metadata', requirements.digest({ repository: aliases.repositoryStorageKey(repository), requestId }) + '.json');
  let manifest;
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    manifest = nativePlanStore.loadNativePlan(path, saved.digest, nativePlans.nativePlanSchema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const current = readNativeIssue(repository, number);
    const catalog = catalogs.nativeCatalog(repository);
    const operations = nativePlans.planNative(current, intent, catalog);
    const refs = [intent.parent, ...intent.blockedBy ?? [], ...intent.blocking ?? []].filter(ref => ref !== null && ref !== undefined);
    const graph = nativeRelations.nativeGraph([current, ...refs.map(nativeRelations.resolveNativeReference)], operations);
    const targets = Object.fromEntries(graph.map(issue => [issue.id, { repository: issue.url.slice('https://github.com/'.length).split('/issues/')[0], number: issue.number }]));
    manifest = nativePlans.nativePlanSchema.parse({ version: 1, repository, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project.root, encoding: 'utf8' }).trim(), configDigest: requirements.digest({ issue: number, intent: taskNativeKey(intent), session }), catalogDigest: requirements.digest(catalog), operations, targets });
    nativePlanStore.saveNativePlan(path, manifest, nativePlans.nativePlanSchema);
  }
  if (aliases.repositoryAlias(manifest.repository) !== aliases.repositoryAlias(repository) || manifest.configDigest !== requirements.digest({ issue: number, intent: taskNativeKey(intent), session })) throw new VerbRefusal('Task native intent changed; reconcile before retry');
  const catalog = catalogs.nativeCatalog(repository);
  if (manifest.catalogDigest !== requirements.digest(catalog)) throw new VerbRefusal('Native field/type definitions changed since planning; reconcile before retry');
  nativePlans.requireCatalogPlan(manifest.operations, catalog);
  const release = acquireLock(path + '.lock.d');
  if (!release) throw new VerbRefusal('Native metadata publication busy; retry the same command');
  try { nativeWrites.publishNativeBatch(manifest); } finally { release(); }
  const native = readNativeIssue(repository, number);
  if (nativePlans.planNative(native, intent, catalog).length) throw new VerbRefusal('Native task intent changed during publication; inspect before retry');
  return { completed: manifest.operations.length, native };
}

export function taskNativeKey(intent: nativePlans.NativeIntent) {
  return { priority: intent.priority, type: intent.type, parent: intent.parent === undefined ? undefined : intent.parent?.id ?? null,
    blockedBy: intent.blockedBy?.map(ref => ref.id).sort(), blocking: intent.blocking?.map(ref => ref.id).sort() };
}

/** Prepare all native facts before the caller persists its first publication boundary. */
export function prepareTaskNative(project: FactoryConfig['projects'][string], values: Record<string, string | boolean | undefined>, number?: number) {
  const repository = project.githubReadiness!.repository;
  const intent = taskNativeIntent(repository, values, project.priorities, number === undefined);
  const catalog = catalogs.nativeCatalog(repository);
  if (intent.type) catalogs.nativeType(catalog, intent.type);
  if (intent.priority) catalogs.nativeOption(catalog, intent.priority);
  const current = number === undefined ? null : readNativeIssue(repository, number);
  if (current && intent.type === undefined) nativeAdmission.requireNativeIssueType(current);
  if (!current) assertCreationDependencies(intent);
  const dependencies = current ? intent.blockedBy ?? current.blockedBy.nodes : intent.blockedBy!;
  return { intent, changes: current ? nativePlans.planNative(current, intent, catalog) : [],
    ready: dependencies.every(issue => issue.state === 'CLOSED') };
}

export function taskAdmissionLabels(project: FactoryConfig['projects'][string], number: number, labels: { name: string }[], requestedState: string, native = readNativeIssue(project.githubReadiness!.repository, number)) {
  nativeAdmission.requireNativeIssueType(native);
  const policy = project.policy;
  const ready = native.blockedBy.nodes.every(issue => issue.state === 'CLOSED');
  const desired = requestedState === 'backlog' ? policy.taskBacklogLabel : ready ? policy.taskReadyLabel : policy.taskWaitingLabel;
  const managed = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel].map(name => name.toLowerCase());
  return [...labels.map(label => label.name).filter(name => !managed.includes(name.toLowerCase())), desired];
}

function assertCreationDependencies(intent: nativePlans.NativeIntent) {
  const blocked = new Set(intent.blocking?.map(reference => reference.id));
  const visited = new Set<string>();
  const pending = [...intent.blockedBy!];
  for (const reference of pending) {
    if (blocked.has(reference.id)) throw new VerbRefusal('New task dependencies would create a cycle');
    if (visited.has(reference.id)) continue;
    visited.add(reference.id);
    pending.push(...nativeRelations.resolveNativeReference(reference).blockedBy.nodes);
  }
}

function requestedNativeType(value: string | boolean | undefined) {
  if (value === undefined) return 'Task';
  if (typeof value !== 'string' || !value.trim()) throw new VerbRefusal('--type must name an enabled native issue type');
  return value;
}
