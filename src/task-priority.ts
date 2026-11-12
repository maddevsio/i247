import { VerbRefusal } from './verb-refusal.js';

/** Config order defines rank and the creation default. */
export function requestedPriority(priorities: string[], value: string | boolean | undefined): string {
  const priority = value === undefined ? priorities[0] : value;
  if (typeof priority !== 'string' || !priorities.includes(priority)) throw new VerbRefusal(`PRIORITY must be one of: ${priorities.join(', ')}`);
  return priority;
}

/** Conflicting priority labels have no rank; missing or unknown labels remain unprioritized. */
export function taskPriority(priorities: string[], labels: string[]): string {
  const normalized = labels.map(label => label.toLowerCase());
  if (new Set(normalized.filter(label => label.startsWith('priority:'))).size > 1) return 'conflict';
  return priorities.find(name => normalized.includes(`priority:${name}`)) ?? 'unprioritized';
}
