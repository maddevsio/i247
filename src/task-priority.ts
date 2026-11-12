import { githubPages } from './pr-observation.js';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { VerbRefusal } from './verb-refusal.js';

type Priorities = FactoryConfig['projects'][string]['priorities'];

/** Numeric rank wins; stable config order breaks ties and supplies legacy ranks. */
export function rankedPriorities(priorities: Priorities) {
  return priorities.map((value, index) => ({ ...(typeof value === 'string' ? { name: value } : value), rank: typeof value === 'string' ? priorities.length - index : value.rank ?? priorities.length - index }))
    .sort((a, b) => b.rank - a.rank);
}

/** Highest configured priority is the creation default. */
export function requestedPriority(priorities: Priorities, value: string | boolean | undefined): string {
  const names = rankedPriorities(priorities).map(priority => priority.name);
  const priority = value === undefined ? names[0] : value;
  if (typeof priority !== 'string' || !names.includes(priority)) throw new VerbRefusal(`PRIORITY must be one of: ${names.join(', ')}`);
  return priority;
}

/** Resolve labels by rank; missing or unknown labels remain unprioritized. */
export function taskPriority(priorities: Priorities, labels: string[]): string {
  const normalized = labels.map(label => label.toLowerCase());
  if (new Set(normalized.filter(label => label.startsWith('priority:'))).size > 1) return 'conflict';
  return rankedPriorities(priorities).find(priority => normalized.includes(`priority:${priority.name}`))?.name ?? 'unprioritized';
}

export function priorityPolicy(priorities: Priorities, labels: string[]) {
  const name = taskPriority(priorities, labels);
  return rankedPriorities(priorities).find(priority => priority.name === name);
}

export function deliveryBlocker(priorities: Priorities, labels: string[], issues: { number: number; state: string; labels: { name: string }[]; pull_request?: unknown }[]) {
  if (priorityPolicy(priorities, labels)?.blocksOtherDeliveries) return null;
  const blockers = issues.filter(issue => issue.state === 'open' && issue.pull_request === undefined && priorityPolicy(priorities, issue.labels.map(label => label.name))?.blocksOtherDeliveries);
  return blockers.length ? `Delivery blocked by priority: ${blockers.map(issue => '#' + issue.number).join(', ')}` : null;
}

export function observeDeliveryBlocker(project: FactoryConfig['projects'][string], labels: string[]) {
  if (!rankedPriorities(project.priorities).some(priority => priority.blocksOtherDeliveries) || priorityPolicy(project.priorities, labels)?.blocksOtherDeliveries) return null;
  return deliveryBlocker(project.priorities, labels, githubPages(`repos/${project.githubReadiness!.repository}/issues?state=open`, z.object({ number: z.number().int().positive(), state: z.string(), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() })));
}
