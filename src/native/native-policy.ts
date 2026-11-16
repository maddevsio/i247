import type { FactoryConfig } from '../config/config.js';
import { rankedPriorities } from '../config/task-priority.js';
import { nativePriority } from './native-read.js';
import { nativeCatalog, nativeOption } from './native-catalog.js';
import { priorityOptions } from './native-priority.js';
import { readNativePriorityIssue, readNativePriorities, type NativePriorityIssue } from './native-priority-read.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type Priorities = FactoryConfig['projects'][string]['priorities'];

/** Native options map back into configured policy; an unknown option cannot grant an exemption. */
export function taskPriority(priorities: Priorities, option: string | null) {
  if (option === null) return 'unprioritized';
  const mapping = priorityOptions(priorities);
  const name = Object.keys(mapping).find(name => mapping[name] === option);
  if (!name) throw new VerbRefusal(`Native Priority option ${option} has no configured policy`);
  return name;
}

export function priorityPolicy(priorities: Priorities, option: string | null) {
  if (option === null) return undefined;
  const name = taskPriority(priorities, option);
  return rankedPriorities(priorities).find(priority => priority.name === name);
}

export function deliveryBlocker(priorities: Priorities, option: string | null, issues: NativePriorityIssue[], fieldId?: string) {
  if (priorityPolicy(priorities, option)?.blocksOtherDeliveries) return null;
  const blockers = issues.filter(issue => issue.state === 'OPEN' && priorityPolicy(priorities, nativePriority(issue, fieldId))?.blocksOtherDeliveries);
  return blockers.length ? `Delivery blocked by priority: ${blockers.map(issue => '#' + issue.number).join(', ')}` : null;
}

export function validatePriorityCatalog(priorities: Priorities, catalog: ReturnType<typeof nativeCatalog>) {
  for (const option of Object.values(priorityOptions(priorities))) nativeOption(catalog, option);
}

/** Re-observe exact native priority and all open blockers immediately before guarded delivery. */
export function observeDeliveryBlocker(project: FactoryConfig['projects'][string], number: number, observed?: NativePriorityIssue) {
  if (!rankedPriorities(project.priorities).some(priority => priority.blocksOtherDeliveries)) return null;
  const repository = project.githubReadiness!.repository;
  const catalog = nativeCatalog(repository);
  validatePriorityCatalog(project.priorities, catalog);
  const option = nativePriority(observed ?? readNativePriorityIssue(repository, number), catalog.field.id);
  if (priorityPolicy(project.priorities, option)?.blocksOtherDeliveries) return null;
  return deliveryBlocker(project.priorities, option, readNativePriorities(repository), catalog.field.id);
}

/** A shared observation boundary supplies validated native policies to CI and the queue. */
export function observePriorityPolicies(project: FactoryConfig['projects'][string]) {
  const repository = project.githubReadiness!.repository;
  const catalog = nativeCatalog(repository);
  validatePriorityCatalog(project.priorities, catalog);
  return readNativePriorities(repository).map(issue => ({ ...issue, policy: priorityPolicy(project.priorities, nativePriority(issue, catalog.field.id)) }));
}
