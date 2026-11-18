import { resolve } from 'node:path';
import { sense } from './sense.js';
import type { FactoryConfig } from '../config/config.js';
import type { SensorConfig } from '../config/sensor-config.js';
import { scheduleThread } from '../schedules/schedule-routing.js';

type ThresholdAlert = Awaited<ReturnType<typeof sensorAlerts>>[number];
type BriefingAlert = ThresholdAlert | { id: string; status: 'pending/slow' | 'unavailable'; reason: string; next: string };

/** Status surfaces observe only explicitly configured thresholds, and show crossings only. */
export async function sensorAlerts(config: FactoryConfig, project: string, role?: string) {
  const alerts = [];
  for (const [id, settings] of Object.entries(config.sensors ?? {})) {
    if (settings.at || !settings.thresholds.length) continue;
    const report = await sense(config, project, id, role);
    for (const sensor of report.sensors) if (sensor.actNow) alerts.push({ id, thresholds: sensor.thresholds, data: sensor.data });
  }
  return alerts;
}

export function renderSensorAlerts(alerts: BriefingAlert[]) {
  return alerts.map(alert => 'next' in alert ? `NOT OBSERVED · ${alert.id}: ${alert.reason}. ${alert.next}\n`
    : `ACT NOW · ${alert.id}: ${alert.thresholds.map(row => `${row.path}=${row.value} > ${row.above}`).join(', ')} · ${JSON.stringify(alert.data)}\n`).join('');
}

function deferredSensor(config: FactoryConfig, project: string, role: string, configPath: string, id: string) {
  const scheduled = Object.entries(config.scheduling?.schedules ?? {}).find(([, schedule]) =>
    schedule.enabled && schedule.backend === 'i247' && schedule.audience.includes(role) && schedule.contents.sensors.includes(id));
  const thread = scheduled && scheduleThread(config, role);
  if (scheduled && thread) return `Configured destination for ${scheduled[0]} is ${role} (${thread}).`;
  const args = [resolve(configPath), project, role, id].map(value => `'${value.replaceAll("'", "'\\''")}'`);
  return `Run i247 sense --config ${args[0]} --project ${args[1]} --role ${args[2]} --sensor ${args[3]}`;
}

async function briefingSensor(config: FactoryConfig, project: string, role: string, configPath: string, id: string, settings: SensorConfig): Promise<BriefingAlert[]> {
  const sensors = { ...config.sensors, [id]: { ...settings, timeoutMs: settings.briefing!.timeoutMs } };
  const { sensors: [sensor] } = await sense({ ...config, sensors }, project, id, role, { bounded: true });
  if (!sensor) return [];
  if ('reason' in sensor) {
    return [{ id, status: sensor.status, reason: sensor.reason, next: deferredSensor(config, project, role, configPath, id) }];
  }
  return sensor.actNow ? [{ id, thresholds: sensor.thresholds, data: sensor.data }] : [];
}

/** Only explicitly configured briefing observations spend a budget. */
export function withBriefingSensorAlerts(config: FactoryConfig, project: string, role: string, configPath: string,
  consume: (alerts: BriefingAlert[]) => void) {
  const selected = Object.entries(config.sensors ?? {}).filter(([, settings]) => settings.enabled && settings.briefing);
  if (!selected.length) return consume([]);
  return Promise.all(selected.map(([id, settings]) => briefingSensor(config, project, role, configPath, id, settings)))
    .then(alerts => consume(alerts.flat()));
}

/** Preserve synchronous read commands when no threshold observation is configured. */
export function withSensorAlerts(config: FactoryConfig, project: string, role: string | undefined,
  consume: (alerts: Awaited<ReturnType<typeof sensorAlerts>>) => void) {
  if (!Object.values(config.sensors ?? {}).some(settings => settings.enabled && !settings.at && settings.thresholds.length)) return consume([]);
  return sensorAlerts(config, project, role).then(consume);
}
