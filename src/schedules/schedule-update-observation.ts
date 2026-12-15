import { loadConfig, withConfigSnapshot } from '../config/file.js';
import type { ScheduleObservation } from '../config/state/schema.js';
import { scheduleStatus } from './schedule-observations.js';

function latestReceipt(observations: ScheduleObservation[]) {
  const latest = [...observations].sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0];
  if (!latest) return;
  const { acceptedRevision, availability, enabled, invocation, lastAttempt } = latest;
  return { acceptedRevision, availability, enabled, invocation, lastAttempt };
}

export function observeUpdateSchedules(configPath: string | undefined) {
  try {
    if (!configPath) throw new Error('No configuration selected');
    const { schedules, loop, available } = withConfigSnapshot(() => scheduleStatus(loadConfig(configPath)));
    return {
      state: 'observed' as const, available, loop,
      schedules: schedules.filter(row => row.desired.enabled).map(row => ({
        id: row.id, backend: row.desired.backend, expected: row.expected, expectedRevision: row.expectedRevision,
        latest: latestReceipt(row.observations),
        lastAttempt: row.observations.flatMap(receipt => receipt.lastAttempt ?? [])
          .sort((a, b) => b.at.localeCompare(a.at))[0],
      })),
    };
  } catch (error) {
    return { state: 'unavailable' as const, reason: (error as Error).message };
  }
}
