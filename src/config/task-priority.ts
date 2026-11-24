import type { FactoryConfig } from './config.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type Priorities = FactoryConfig['priorities'];

/** Numeric rank wins; stable config order breaks ties and supplies legacy ranks. */
export function rankedPriorities(priorities: Priorities) {
  return priorities.map((value, index) => ({ ...(typeof value === 'string' ? { name: value } : value), rank: typeof value === 'string' ? priorities.length - index : value.rank ?? priorities.length - index }))
    .sort((a, b) => b.rank - a.rank);
}

export function urgentMessagePriorities(priorities: Priorities) {
  return rankedPriorities(priorities).filter(priority => priority.urgentMessages).map(priority => priority.name);
}

/** Highest configured priority is the creation default. */
export function requestedPriority(priorities: Priorities, value: string | boolean | undefined): string {
  const names = rankedPriorities(priorities).map(priority => priority.name);
  const priority = value === undefined ? names[0] : value;
  if (typeof priority !== 'string' || !names.includes(priority)) throw new VerbRefusal(`PRIORITY must be one of: ${names.join(', ')}`);
  return priority;
}
