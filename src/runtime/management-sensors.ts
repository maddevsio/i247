import { quote } from '../onboarding/process.js';
import type { FactoryConfig } from '../config/config.js';
import { loadConfig } from '../config/file.js';
import { configProblem } from '../config/diagnostics.js';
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

export function validateRoleSensorLists(config: FactoryConfig): void {
  for (const [audience, settings] of Object.entries(config.roles)) {
    for (const [index, id] of (settings.sensors ?? []).entries()) {
      if (!sensorAvailable(config, id, audience)) {
        configProblem(`roles.${audience}.sensors[${index}]`, `Sensor "${id}" is unknown, disabled or unavailable to ${audience}`,
          'Select an enabled sensor with this role in its audience, or remove the sensor', 'host-load');
      }
    }
  }
}

function selectSensors(config: FactoryConfig, roles: readonly string[], fallback: readonly string[]) {
  validateRoleSensorLists(config);
  return roles.map(role => {
    if (!Object.hasOwn(config.roles, role)) throw new VerbRefusal(`Unknown sensor audience role "${role}".`);
    return [...new Set(config.roles[role].sensors ?? fallback)];
  });
}

export function roleSensorLists(path: string, roles: readonly string[], fallback: readonly string[] = []) {
  return selectSensors(loadConfig(path), roles, fallback);
}

const fullInventorySensors = new Set(['board', 'flow', 'delivery-waste', 'thread-observation']);

/** The periodic T3 path uses the bounded readiness checkpoint for built-in flow. */
export function boundedManagementSensorLists(path: string, roles: readonly string[], fallback: readonly string[]) {
  const config = loadConfig(path);
  return selectSensors(config, roles, fallback).map(ids =>
    ids.filter(id => !fullInventorySensors.has(id) || Boolean(config.sensors?.[id]?.command)));
}

/** Retained v20 workflow calls this entry point with its original routed pair. */
export function managementSensorListsFromPath(path: string) {
  const config = loadConfig(path);
  const [supervisor, coordinator] = selectSensors(config, [config.topology.entrypoint, workflowRole(config, 'task.assign')], ['host-load']);
  return { supervisor, coordinator };
}

export async function readManagementSensors(path: string, revision: number, audience: ManagementAudience, ids: readonly string[],
  retained?: ReturnType<typeof hostObservation.parse>, signal?: AbortSignal) {
  const config = loadConfig(path);
  return Promise.all(ids.map(async id => {
    try {
      signal?.throwIfAborted();
      if (id === 'host-load' && sensorAvailable(config, id, audience)) {
        const data = policyHostObservation(path, revision, retained);
        return { id, status: data.reason ? 'unavailable' : 'observed', data, reason: data.reason, thresholds: [] };
      }
      if (id !== 'host-load') {
        const { sensors } = await sense(config, config.id, id, audience, { bounded: true, signal });
        const entry = sensors[0];
        if (entry) return { id, status: entry.status, data: entry.data, reason: 'reason' in entry ? entry.reason : null, thresholds: entry.thresholds };
      }
    } catch {
      signal?.throwIfAborted();
      return { id, status: 'unavailable', data: null, reason: 'Sensor observation failed', thresholds: [] };
    }
    return { id, status: 'unavailable', data: null, reason: 'Sensor is no longer enabled for this role', thresholds: [] };
  }));
}

export async function readScheduledManagementSensors(path: string, revision: number, audience: string, signal: AbortSignal) {
  const config = loadConfig(path);
  const [selected] = selectSensors(config, [audience], ['host-load']);
  const [ids] = boundedManagementSensorLists(path, [audience], ['host-load']);
  const readings = await readManagementSensors(path, revision, audience, ids, undefined, signal);
  const confirmed = readings.filter(reading => reading.status === 'observed');
  const retry = (id: string) => `i247 sense --config ${quote(path)} --sensor ${id} --role ${audience} --format json`;
  const unverified = [
    ...readings.filter(reading => reading.status !== 'observed').map(reading => ({
      input: reading.id, reason: reading.reason, retry: retry(reading.id),
    })),
    ...selected.filter(id => !ids.includes(id)).map(id => ({
      input: id, reason: 'Full inventory requires a separate observation', retry: retry(id),
    })),
  ];
  return { confirmed, unverified };
}
