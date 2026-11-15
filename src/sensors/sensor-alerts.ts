import { sense } from './sense.js';
import type { FactoryConfig } from '../config/config.js';

/** Status surfaces observe only explicitly configured thresholds, and show crossings only. */
export async function sensorAlerts(config: FactoryConfig, project: string, role?: string) {
  const alerts = [];
  for (const [id, settings] of Object.entries(config.projects[project].sensors ?? {})) {
    if (settings.at || !settings.thresholds.length) continue;
    const report = await sense(config, project, id, role);
    for (const sensor of report.sensors) if (sensor.actNow) alerts.push({ id, thresholds: sensor.thresholds, data: sensor.data });
  }
  return alerts;
}

export function renderSensorAlerts(alerts: Awaited<ReturnType<typeof sensorAlerts>>) {
  return alerts.map(alert => `ACT NOW · ${alert.id}: ${alert.thresholds.map(row => `${row.path}=${row.value} > ${row.above}`).join(', ')} · ${JSON.stringify(alert.data)}\n`).join('');
}

/** Preserve synchronous read commands when no threshold observation is configured. */
export function withSensorAlerts(config: FactoryConfig, project: string, role: string | undefined,
  consume: (alerts: Awaited<ReturnType<typeof sensorAlerts>>) => void) {
  if (!Object.values(config.projects[project].sensors ?? {}).some(settings => settings.enabled && !settings.at && settings.thresholds.length)) return consume([]);
  return sensorAlerts(config, project, role).then(consume);
}
