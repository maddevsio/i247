import type { FactoryConfig } from '../config/config.js';
import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { builtinSensors } from '../sensors/builtin-sensors.js';
import { sense } from '../sensors/sense.js';
import { observationAudience } from '../sensors/thread-observation/subjects.js';
import { policyHostObservation } from './management-observation.js';
import { workflowRole } from './workflow-role.js';
import type { hostObservation, ManagementAudience } from './management-facts.js';

function sensorAvailable(config: FactoryConfig, id: string, audience: string): boolean {
  const settings = Object.hasOwn(config.sensors ?? {}, id) ? config.sensors![id] : undefined;
  const builtin = Object.hasOwn(builtinSensors, id) ? builtinSensors[id as keyof typeof builtinSensors] : undefined;
  if (!builtin && !settings?.command) return false;
  if (!settings) return !(builtin && 'defaultEnabled' in builtin && !builtin.defaultEnabled);
  if (!settings.enabled || (settings.audience.length && !settings.audience.includes(audience))) return false;
  return id !== 'thread-observation' || observationAudience(config, settings.audience).includes(audience);
}

export function managementSensorLists(config: FactoryConfig) {
  const lists = config.t3?.management?.sensors;
  if (!lists) return { supervisor: ['host-load'], coordinator: ['host-load'] };
  const audiences = { supervisor: config.topology.entrypoint, coordinator: workflowRole(config, 'task.assign') };
  for (const key of Object.keys(audiences) as (keyof typeof audiences)[]) {
    const audience = audiences[key];
    for (const id of lists[key]) {
      if (!sensorAvailable(config, id, audience)) {
        throw new VerbRefusal(`Sensor "${id}" is unknown, disabled or unavailable to ${audience} under t3.management.sensors.`);
      }
    }
  }
  return { supervisor: [...new Set(lists.supervisor)], coordinator: [...new Set(lists.coordinator)] };
}

export function managementSensorListsFromPath(path: string) {
  return managementSensorLists(loadConfig(path));
}

export async function readManagementSensors(path: string, revision: number, audience: ManagementAudience, ids: readonly string[],
  retained?: ReturnType<typeof hostObservation.parse>) {
  const config = loadConfig(path);
  return Promise.all(ids.map(async id => {
    try {
      if (id === 'host-load') {
        const data = policyHostObservation(path, revision, retained);
        return { id, status: data.reason ? 'unavailable' : 'observed', data, reason: data.reason, thresholds: [] };
      }
      const acquisition = config.sensors?.[id]?.command ? undefined : { bounded: true as const };
      const { sensors } = await sense(config, config.id, id, audience, acquisition);
      const entry = sensors[0];
      if (entry) return { id, status: entry.status, data: entry.data, reason: 'reason' in entry ? entry.reason : null, thresholds: entry.thresholds };
    } catch {
      return { id, status: 'unavailable', data: null, reason: 'Sensor observation failed', thresholds: [] };
    }
    return { id, status: 'unavailable', data: null, reason: 'Sensor is no longer enabled for this role', thresholds: [] };
  }));
}
