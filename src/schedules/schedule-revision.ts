import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import type { ScheduleDeclaration } from '../config/schedule-config.js';

type Inputs = Pick<FactoryConfig, 'scheduling' | 'sensors' | 'context' | 'language' | 'roles' | 'notifications' | 'capacity' | 'policy'>;

function sensorInputs(settings: NonNullable<Inputs['sensors']>[string] | undefined) {
  if (!settings) return null;
  const { enabled, audience, command, timeoutMs, waitingMinutes, windowDays, teamAdvice, threadObservation, thresholds } = settings;
  return { enabled, audience, command, timeoutMs, waitingMinutes, windowDays, teamAdvice, threadObservation, thresholds };
}

function i247Inputs(config: Inputs, entry: Extract<ScheduleDeclaration, { backend: 'i247' }>) {
  const channels = config.notifications?.channels ?? {};
  const notifyOwner = entry.audience.includes('owner') && Object.keys(channels).length > 0;
  const formats = entry.audience.map(role => [config.roles[role]?.alias ?? role, config.roles[role]?.language ?? config.language,
    config.roles[role]?.permissions.includes('supervision.read') ?? false]);
  return {
    alias: config.scheduling?.alias,
    command: !notifyOwner || entry.audience.some(role => role !== 'owner') ? config.scheduling?.command : undefined,
    notifications: notifyOwner ? channels : undefined,
    timezone: formats.some(([, , detail]) => detail === true) ? Object.values(channels).find(channel => channel.timezone)?.timezone : undefined,
    formats,
    sensors: entry.contents.sensors.map(id => sensorInputs(config.sensors?.[id])),
    capacity: entry.contents.sensors.includes('capacity') ? [config.capacity, config.policy.capacityFreshMs, config.policy.capacityHistoryMs] : undefined,
  };
}

/** Revision of the declared work and delivery inputs. Actual bindings are checked separately. */
export function effectiveScheduleRevision(config: Inputs, entry: ScheduleDeclaration) {
  const { backend, owner, audience, timing, enabled, contents } = entry;
  const inputs = backend === 'i247' ? i247Inputs(config, entry)
    : entry.contents.kind === 'context' ? config.context[entry.contents.reference] : undefined;
  return createHash('sha256').update(JSON.stringify({ backend, owner, audience, timing, enabled, contents, inputs })).digest('hex');
}
