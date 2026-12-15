import { loadConfig, withConfigSnapshot } from '../config/file.js';
import type { ScheduleObservation } from '../config/state/schema.js';
import { scheduleStatus } from './schedule-observations.js';

function invocationReceipt(receipt?: ScheduleObservation) {
  if (!receipt) return;
  const { schedulerId, observedAt, acceptedRevision, invocation, lastAttempt } = receipt;
  return { schedulerId, observedAt, acceptedRevision, invocation, lastAttempt };
}

export function observeUpdateSchedules(configPath: string | undefined) {
  try {
    if (!configPath) throw new Error('No configuration selected');
    const { schedules, loop, available } = withConfigSnapshot(() => scheduleStatus(loadConfig(configPath)));
    return {
      state: 'observed' as const, available, loop,
      schedules: schedules.filter(row => row.desired.enabled).map(row => ({
        id: row.id, backend: row.desired.backend, expected: row.expected, expectedRevision: row.expectedRevision,
        status: row.status, reason: row.reason, current: invocationReceipt(row.current),
        historicalInvocation: row.observations.some(receipt => receipt.invocation !== undefined),
        lastAttempt: row.observations.flatMap(receipt => receipt.lastAttempt ?? [])
          .sort((a, b) => b.at.localeCompare(a.at))[0],
      })),
    };
  } catch (error) {
    return { state: 'unavailable' as const, reason: (error as Error).message };
  }
}
