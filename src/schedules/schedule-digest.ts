import type { ScheduleState } from './schedule-store.js';
import type { FactoryConfig } from '../config/config.js';
import type { sense } from '../sensors/sense.js';
import { localeMessages } from '../locales/locale-catalog.js';
import { compactDigest } from '../notifications/compact-digest.js';

type Report = Awaited<ReturnType<typeof sense>>;

export function audienceDigest(config: FactoryConfig, role: string, report: Report, detailed: boolean) {
  const language = config.roles[role]?.language ?? config.language;
  const timezone = Object.values(config.notifications?.channels ?? {}).find(channel => channel.timezone)?.timezone;
  const thresholds = Object.fromEntries(report.sensors.map(sensor => [sensor.id, config.sensors?.[sensor.id]?.thresholds ?? []]));
  const context = role === 'owner' ? undefined : { thresholds };
  const text = compactDigest(report, detailed, language, detailed || context ? timezone : undefined, context);
  const noBoard = detailed && report.sensors.some(sensor => sensor.id === 'capacity') && !report.sensors.some(sensor => sensor.id === 'board');
  return noBoard ? `${text}\n\n${localeMessages(language).noBoard}` : text;
}

export function quietReason(report: Report, previous: ScheduleState[string] | undefined, condition: string, active: boolean) {
  if (!report.sensors.some(sensor => sensor.status === 'observed') && !report.teamAdvice?.advice.length) return 'no completed observations';
  if (previous?.dispatchUnconfirmed) return 'previous dispatch is unconfirmed';
  if (condition === 'threshold' && !active) return 'threshold not crossed';
  return 'digest unchanged';
}
