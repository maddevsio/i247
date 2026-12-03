import { githubAccountingSnapshot } from './github-accounting.js';
import type { DeliveryCounters } from '../platform/command-progress.js';

/** Primary points refer only to GraphQL; absent observations retain the reporter's unknown state. */
export function githubProgressCounters(): DeliveryCounters {
  const snapshot = githubAccountingSnapshot();
  const known = (value: number | 'unknown') => value === 'unknown' ? null : value;
  return { calls: known(snapshot.calls), writes: known(snapshot.writes), points: known(snapshot.graphql.points) };
}
