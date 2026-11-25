import { admissionLabel } from './task-edit-state.js';
import { taskFieldsDriver, type TaskFieldsDriver, type TaskFieldsIntent } from '../task-fields/task-fields-driver.js';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as requirements from '../publication/github-requirements.js';
import type { FactoryConfig } from '../config/config.js';
import { acquireLock } from '../platform/node-lock.js';
import * as taskTemplate from './task-template.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import * as aliases from '../github/repository-alias.js';

/** Explicit switches are the only relationship input; omission preserves existing native values. */
export function taskNativeIntent(repository: string, values: Record<string, string | boolean | undefined>, priorities: FactoryConfig['priorities'], creating: boolean, fields = taskFieldsDriver()): TaskFieldsIntent {
  const intent: TaskFieldsIntent = {};
  for (const [key, field] of [['parent', 'parent'], ['depends', 'blockedBy'], ['blocks', 'blocking']] as const) {
    if (values[key] === undefined && !creating) continue;
    if (values[key] !== undefined && typeof values[key] !== 'string') throw new VerbRefusal('Native relationship switches require text references');
    const label = { parent: 'Parent', depends: 'Depends on', blocks: 'Blocks' }[key];
    const numbers = taskTemplate.references(values[key] === '—' ? undefined : values[key] as string | undefined, label);
    const resolved = numbers.map(number => fields.readIssue(repository, number));
    if (field === 'parent') intent.parent = resolved[0] ?? null;
    else intent[field] = resolved;
  }
  if (values.priority !== undefined) {
    const options = fields.priorityOptions(priorities);
    const name = String(values.priority);
    if (!Object.hasOwn(options, name)) throw new VerbRefusal('Unknown configured task priority');
    intent.priority = options[name];
  }
  if (values.type !== undefined || creating) intent.type = requestedNativeType(values.type);
  return intent;
}

const savedPlanSchema = z.object({ digest: z.string() });

/** Reuse the durable native journal for task publication; never re-plan an uncertain write. */
export function publishTaskNative(project: FactoryConfig, number: number, intent: TaskFieldsIntent, requestId: string, session: string) {
  const repository = project.githubReadiness!.repository;
  const fields = taskFieldsDriver(project);
  const configDigest = requirements.digest({ issue: number, intent: taskNativeKey(intent), session });
  const { path, manifest } = taskNativeJournal(project.root, repository, number, requestId, configDigest, fields);
  const plan = manifest ?? createTaskNativePlan(project.root, repository, number, intent, configDigest, fields, path);
  if (aliases.repositoryAlias(plan.repository) !== aliases.repositoryAlias(repository) || plan.configDigest !== configDigest) throw new VerbRefusal('Task native intent changed; reconcile before retry');
  const catalog = fields.catalog(repository);
  if (plan.catalogDigest !== requirements.digest(catalog)) throw new VerbRefusal('Native field/type definitions changed since planning; reconcile before retry');
  fields.requireCatalogPlan(plan.operations, catalog);
  const release = acquireLock(path + '.lock.d');
  if (!release) throw new VerbRefusal('Native metadata publication busy; retry the same command');
  try { fields.publishBatch(plan); } finally { release(); }
  const native = fields.readIssue(repository, number);
  if (fields.plan(native, intent, catalog).length) throw new VerbRefusal('Native task intent changed during publication; inspect before retry');
  return { completed: plan.operations.length, native };
}

function taskNativeJournal(root: string, repository: string, number: number, requestId: string, configDigest: string, fields: TaskFieldsDriver) {
  const key = { repository: aliases.repositoryStorageKey(repository), requestId };
  const directory = join(root, '.state', 'native-metadata');
  const path = join(directory, requirements.digest({ ...key, number }) + '.json');
  const manifest = loadTaskNativePlan(path, fields);
  if (manifest) return { path, manifest };

  const legacyPath = join(directory, requirements.digest(key) + '.json');
  const legacy = loadTaskNativePlan(legacyPath, fields);
  if (legacy?.configDigest === configDigest) return { path: legacyPath, manifest: legacy };
  // A legacy journal for an existing target still protects that target from re-planning.
  if (legacy && Object.values(legacy.targets).some(target => target.number === number && aliases.repositoryStorageKey(target.repository) === key.repository)) {
    throw new VerbRefusal('Task native intent changed; reconcile before retry');
  }
  return { path, manifest: undefined };
}

function loadTaskNativePlan(path: string, fields: TaskFieldsDriver) {
  try {
    const saved = savedPlanSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    return fields.loadPlan(path, saved.digest, fields.planSchema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

function createTaskNativePlan(root: string, repository: string, number: number, intent: TaskFieldsIntent, configDigest: string, fields: TaskFieldsDriver, path: string) {
  const current = fields.readIssue(repository, number);
  const catalog = fields.catalog(repository);
  const operations = fields.plan(current, intent, catalog);
  const refs = [intent.parent, ...intent.blockedBy ?? [], ...intent.blocking ?? []].filter(ref => ref !== null && ref !== undefined);
  const graph = fields.graph([current, ...refs.map(reference => fields.resolveReference(reference))], operations);
  const targets = Object.fromEntries(graph.map(issue => [issue.id, { repository: issue.url.slice('https://github.com/'.length).split('/issues/')[0], number: issue.number }]));
  const manifest = fields.planSchema.parse({ version: 1, repository, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), configDigest, catalogDigest: requirements.digest(catalog), operations, targets });
  fields.savePlan(path, manifest, fields.planSchema);
  return manifest;
}

export function taskNativeKey(intent: TaskFieldsIntent) {
  return { priority: intent.priority, type: intent.type, parent: intent.parent === undefined ? undefined : intent.parent?.id ?? null,
    blockedBy: intent.blockedBy?.map(ref => ref.id).sort(), blocking: intent.blocking?.map(ref => ref.id).sort() };
}

/** Prepare all native facts before the caller persists its first publication boundary. */
export function prepareTaskNative(project: FactoryConfig, values: Record<string, string | boolean | undefined>, number?: number) {
  const repository = project.githubReadiness!.repository;
  const intent = taskNativeIntent(repository, values, project.priorities, number === undefined, taskFieldsDriver(project));
  const catalog = taskFieldsDriver(project).catalog(repository);
  if (intent.type) taskFieldsDriver(project).type(catalog, intent.type);
  if (intent.priority) taskFieldsDriver(project).option(catalog, intent.priority);
  const current = number === undefined ? null : taskFieldsDriver(project).readIssue(repository, number);
  if (current && intent.type === undefined) taskFieldsDriver(project).requireIssueType(current);
  if (!current) assertCreationDependencies(intent, taskFieldsDriver(project));
  const dependencies = current ? intent.blockedBy ?? current.blockedBy.nodes : intent.blockedBy!;
  return { intent, changes: current ? taskFieldsDriver(project).plan(current, intent, catalog) : [],
    ready: dependencies.every(issue => issue.state === 'CLOSED') };
}

export function taskAdmissionLabels(project: FactoryConfig, number: number, labels: { name: string }[], requestedState: string, native = taskFieldsDriver(project).readIssue(project.githubReadiness!.repository, number)) {
  taskFieldsDriver(project).requireIssueType(native);
  const policy = project.policy;
  const ready = native.blockedBy.nodes.every(issue => issue.state === 'CLOSED');
  const desired = admissionLabel(policy, requestedState, ready);
  const managed = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel].map(name => name.toLowerCase());
  return [...labels.map(label => label.name).filter(name => !managed.includes(name.toLowerCase())), desired];
}

function assertCreationDependencies(intent: TaskFieldsIntent, fields: ReturnType<typeof taskFieldsDriver>) {
  const blocked = new Set(intent.blocking?.map(reference => reference.id));
  const visited = new Set<string>();
  const pending = [...intent.blockedBy!];
  for (const reference of pending) {
    if (blocked.has(reference.id)) throw new VerbRefusal('New task dependencies would create a cycle');
    if (visited.has(reference.id)) continue;
    visited.add(reference.id);
    pending.push(...fields.resolveReference(reference).blockedBy.nodes);
  }
}

function requestedNativeType(value: string | boolean | undefined) {
  if (value === undefined) return 'Task';
  if (typeof value !== 'string' || !value.trim()) throw new VerbRefusal('--type must name an enabled native issue type');
  return value;
}
