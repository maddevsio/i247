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
  const supervision = entry.audience.flatMap(role => {
    const settings = config.roles[role];
    return settings?.permissions.includes('supervision.read') ? [[role, settings.alias ?? role, settings.language ?? config.language]] : [];
  });
  return {
    alias: config.scheduling?.alias,
    command: !notifyOwner || entry.audience.some(role => role !== 'owner') ? config.scheduling?.command : undefined,
    notification: notifyOwner ? { channels, language: config.roles.supervisor?.language ?? config.language } : undefined,
    timezone: supervision.length ? Object.values(channels).find(channel => channel.timezone)?.timezone : undefined,
    supervision,
    assignmentActors: supervision.length ? Object.entries(config.roles).filter(([, role]) => role.permissions.includes('task.assign'))
      .map(([id, role]) => role.alias ?? id) : undefined,
    sensors: entry.contents.sensors.map(id => sensorInputs(config.sensors?.[id])),
    capacity: entry.contents.sensors.includes('capacity') ? [config.capacity, config.policy.capacityFreshMs, config.policy.capacityHistoryMs] : undefined,
  };
}

/** Revision of the declared work and delivery inputs. Actual bindings are checked separately. */
export function effectiveScheduleRevision(config: Inputs, entry: ScheduleDeclaration) {
  const { backend, owner, audience, timing, enabled, contents } = entry;
  const contextInput = contents.kind === 'context' ? config.context[contents.reference] : undefined;
  const inputs = backend === 'i247' ? i247Inputs(config, entry) : contextInput;
  const mode = backend === 'i247' ? entry.steerWhen ?? entry.delivery : undefined;
  return createHash('sha256').update(JSON.stringify({ backend, owner, audience, timing, enabled, contents, inputs,
    delivery: mode === 'queue' ? undefined : mode })).digest('hex');
}
