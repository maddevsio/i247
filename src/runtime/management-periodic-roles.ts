import { loadConfig } from '../config/file.js';
import { millisecondsPerSecond, millisecondsPerMinute, millisecondsPerHour, millisecondsPerDay } from '../model/time-units.js';
import { managementKey, managementStopped, readManagement, recordedManagementRun } from './management-state.js';

const durationUnits = { s: millisecondsPerSecond, m: millisecondsPerMinute, h: millisecondsPerHour, d: millisecondsPerDay };

export function periodicIntervalMs(interval: string): number {
  return Number(interval.slice(0, -1)) * durationUnits[interval.at(-1) as keyof typeof durationUnits];
}

export function managementPeriodicRoles(path: string) {
  const config = loadConfig(path);
  return Object.entries(config.t3?.management?.periodicRoles ?? {}).map(([role, settings]) => {
    const profile = config.profiles[config.roles[role].profile];
    return {
      role, waitMs: periodicIntervalMs(settings.interval), prompt: settings.prompt ?? '',
      permissions: config.roles[role].permissions, reportTo: settings.reportTo ?? null,
      model: { instanceId: profile.provider, model: profile.model },
    };
  });
}

export function periodicManagementRunning(path: string, run: string) {
  const config = loadConfig(path);
  return readManagement(config, path, database =>
    !managementStopped(database) && recordedManagementRun(database, managementKey(path)) === run) === true;
}
