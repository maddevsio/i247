import type { FactoryConfig } from './config.js';
import { rankedPriorities } from './task-priority.js';
import { nativePriority, readNativeIssue, readNativeIssues } from './native-read.js';
import { nativeCatalog, nativeOption } from './native-catalog.js';
import { priorityOptions } from './native-priority.js';
import type { NativeIssue } from './native-schema.js';
import { VerbRefusal } from './verb-refusal.js';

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
  const name = taskPriority(priorities, option);
  return rankedPriorities(priorities).find(priority => priority.name === name);
}

export function deliveryBlocker(priorities: Priorities, option: string | null, issues: NativeIssue[]) {
  if (priorityPolicy(priorities, option)?.blocksOtherDeliveries) return null;
  const blockers = issues.filter(issue => issue.state === 'OPEN' && priorityPolicy(priorities, nativePriority(issue))?.blocksOtherDeliveries);
  return blockers.length ? `Delivery blocked by priority: ${blockers.map(issue => '#' + issue.number).join(', ')}` : null;
}

export function validatePriorityCatalog(priorities: Priorities, catalog: ReturnType<typeof nativeCatalog>) {
  for (const option of Object.values(priorityOptions(priorities))) nativeOption(catalog, option);
}

/** Re-observe exact native priority and all open blockers immediately before guarded delivery. */
export function observeDeliveryBlocker(project: FactoryConfig['projects'][string], number: number) {
  if (!rankedPriorities(project.priorities).some(priority => priority.blocksOtherDeliveries)) return null;
  const repository = project.githubReadiness!.repository;
  validatePriorityCatalog(project.priorities, nativeCatalog(repository));
  const option = nativePriority(readNativeIssue(repository, number));
  if (priorityPolicy(project.priorities, option)?.blocksOtherDeliveries) return null;
  return deliveryBlocker(project.priorities, option, readNativeIssues(repository, true));
}
