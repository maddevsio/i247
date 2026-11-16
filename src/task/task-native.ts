import { taskFieldsDriver, type TaskFieldsIntent } from '../task-fields/task-fields-driver.js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as requirements from '../publication/github-requirements.js';
import type { FactoryConfig } from '../config/config.js';
import { acquireLock } from '../platform/node-lock.js';
import * as taskTemplate from './task-template.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import * as aliases from '../github/repository-alias.js';

/** Explicit switches are the only relationship input; omission preserves existing native values. */
export function taskNativeIntent(repository: string, values: Record<string, string | boolean | undefined>, priorities: FactoryConfig['projects'][string]['priorities'], creating: boolean): TaskFieldsIntent {
  const intent: TaskFieldsIntent = {};
  for (const [key, field] of [['parent', 'parent'], ['depends', 'blockedBy'], ['blocks', 'blocking']] as const) {
    if (values[key] === undefined && !creating) continue;
    if (values[key] !== undefined && typeof values[key] !== 'string') throw new VerbRefusal('Native relationship switches require text references');
    const label = { parent: 'Parent', depends: 'Depends on', blocks: 'Blocks' }[key];
    const numbers = taskTemplate.references(values[key] === '—' ? undefined : values[key] as string | undefined, label);
    const resolved = numbers.map(number => taskFieldsDriver().readIssue(repository, number));
    if (field === 'parent') intent.parent = resolved[0] ?? null;
    else intent[field] = resolved;
  }
  if (values.priority !== undefined) {
    const options = taskFieldsDriver().priorityOptions(priorities);
    const name = String(values.priority);
    if (!Object.hasOwn(options, name)) throw new VerbRefusal('Unknown configured task priority');
    intent.priority = options[name];
  }
  if (values.type !== undefined || creating) intent.type = requestedNativeType(values.type);
  return intent;
}

/** Reuse the durable native journal for task publication; never re-plan an uncertain write. */
export function publishTaskNative(project: FactoryConfig['projects'][string], number: number, intent: TaskFieldsIntent, requestId: string, session: string) {
  const repository = project.githubReadiness!.repository;
  const path = join(project.root, '.state', 'native-metadata', requirements.digest({ repository: aliases.repositoryStorageKey(repository), requestId }) + '.json');
  let manifest;
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    manifest = taskFieldsDriver(project.tasks.driver).loadPlan(path, saved.digest, taskFieldsDriver(project.tasks.driver).planSchema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const current = taskFieldsDriver(project.tasks.driver).readIssue(repository, number);
    const catalog = taskFieldsDriver(project.tasks.driver).catalog(repository);
    const operations = taskFieldsDriver(project.tasks.driver).plan(current, intent, catalog);
    const refs = [intent.parent, ...intent.blockedBy ?? [], ...intent.blocking ?? []].filter(ref => ref !== null && ref !== undefined);
    const graph = taskFieldsDriver(project.tasks.driver).graph([current, ...refs.map(taskFieldsDriver(project.tasks.driver).resolveReference)], operations);
    const targets = Object.fromEntries(graph.map(issue => [issue.id, { repository: issue.url.slice('https://github.com/'.length).split('/issues/')[0], number: issue.number }]));
    manifest = taskFieldsDriver(project.tasks.driver).planSchema.parse({ version: 1, repository, revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project.root, encoding: 'utf8' }).trim(), configDigest: requirements.digest({ issue: number, intent: taskNativeKey(intent), session }), catalogDigest: requirements.digest(catalog), operations, targets });
    taskFieldsDriver(project.tasks.driver).savePlan(path, manifest, taskFieldsDriver(project.tasks.driver).planSchema);
  }
  if (aliases.repositoryAlias(manifest.repository) !== aliases.repositoryAlias(repository) || manifest.configDigest !== requirements.digest({ issue: number, intent: taskNativeKey(intent), session })) throw new VerbRefusal('Task native intent changed; reconcile before retry');
  const catalog = taskFieldsDriver(project.tasks.driver).catalog(repository);
  if (manifest.catalogDigest !== requirements.digest(catalog)) throw new VerbRefusal('Native field/type definitions changed since planning; reconcile before retry');
  taskFieldsDriver(project.tasks.driver).requireCatalogPlan(manifest.operations, catalog);
  const release = acquireLock(path + '.lock.d');
  if (!release) throw new VerbRefusal('Native metadata publication busy; retry the same command');
  try { taskFieldsDriver(project.tasks.driver).publishBatch(manifest); } finally { release(); }
  const native = taskFieldsDriver(project.tasks.driver).readIssue(repository, number);
  if (taskFieldsDriver(project.tasks.driver).plan(native, intent, catalog).length) throw new VerbRefusal('Native task intent changed during publication; inspect before retry');
  return { completed: manifest.operations.length, native };
}

export function taskNativeKey(intent: TaskFieldsIntent) {
  return { priority: intent.priority, type: intent.type, parent: intent.parent === undefined ? undefined : intent.parent?.id ?? null,
    blockedBy: intent.blockedBy?.map(ref => ref.id).sort(), blocking: intent.blocking?.map(ref => ref.id).sort() };
}

/** Prepare all native facts before the caller persists its first publication boundary. */
export function prepareTaskNative(project: FactoryConfig['projects'][string], values: Record<string, string | boolean | undefined>, number?: number) {
  const repository = project.githubReadiness!.repository;
  const intent = taskNativeIntent(repository, values, project.priorities, number === undefined);
  const catalog = taskFieldsDriver(project.tasks.driver).catalog(repository);
  if (intent.type) taskFieldsDriver(project.tasks.driver).type(catalog, intent.type);
  if (intent.priority) taskFieldsDriver(project.tasks.driver).option(catalog, intent.priority);
  const current = number === undefined ? null : taskFieldsDriver(project.tasks.driver).readIssue(repository, number);
  if (current && intent.type === undefined) taskFieldsDriver(project.tasks.driver).requireIssueType(current);
  if (!current) assertCreationDependencies(intent);
  const dependencies = current ? intent.blockedBy ?? current.blockedBy.nodes : intent.blockedBy!;
  return { intent, changes: current ? taskFieldsDriver(project.tasks.driver).plan(current, intent, catalog) : [],
    ready: dependencies.every(issue => issue.state === 'CLOSED') };
}

export function taskAdmissionLabels(project: FactoryConfig['projects'][string], number: number, labels: { name: string }[], requestedState: string, native = taskFieldsDriver(project.tasks.driver).readIssue(project.githubReadiness!.repository, number)) {
  taskFieldsDriver(project.tasks.driver).requireIssueType(native);
  const policy = project.policy;
  const ready = native.blockedBy.nodes.every(issue => issue.state === 'CLOSED');
  const desired = requestedState === 'backlog' ? policy.taskBacklogLabel : ready ? policy.taskReadyLabel : policy.taskWaitingLabel;
  const managed = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel].map(name => name.toLowerCase());
  return [...labels.map(label => label.name).filter(name => !managed.includes(name.toLowerCase())), desired];
}

function assertCreationDependencies(intent: TaskFieldsIntent) {
  const blocked = new Set(intent.blocking?.map(reference => reference.id));
  const visited = new Set<string>();
  const pending = [...intent.blockedBy!];
  for (const reference of pending) {
    if (blocked.has(reference.id)) throw new VerbRefusal('New task dependencies would create a cycle');
    if (visited.has(reference.id)) continue;
    visited.add(reference.id);
    pending.push(...taskFieldsDriver().resolveReference(reference).blockedBy.nodes);
  }
}

function requestedNativeType(value: string | boolean | undefined) {
  if (value === undefined) return 'Task';
  if (typeof value !== 'string' || !value.trim()) throw new VerbRefusal('--type must name an enabled native issue type');
  return value;
}
