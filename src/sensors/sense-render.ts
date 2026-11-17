import { threadSensorBrief } from './thread-observation/sensor.js';
import { boardBrief } from './board-summary.js';
import { hostLoadBrief } from './host-load.js';
import { flowBrief } from './flow.js';
import { durationBrief } from './duration-brief.js';
import { capacityBrief } from './capacity-brief.js';
import { timingBrief } from './timing-summary.js';

function keyNumbers(data: unknown, prefix = ''): string[] {
  if (data === null || typeof data !== 'object') return [];
  return Object.entries(data).flatMap(([key, value]) => {
    if (['observed_at', 'observedAt', 'generated_at', 'age_seconds', 'freshness'].includes(key)) return [];
    const path = prefix + key;
    if (typeof value === 'number') return [`${path}=${key.endsWith('Ms') || key.endsWith('_ms') ? durationBrief(value) : value}`];
    if (Array.isArray(value)) return [`${path}=${value.length}`];
    return keyNumbers(value, `${path}.`);
  });
}

export function renderSense(report: Awaited<ReturnType<typeof import('./sense.js').sense>>) {
  return report.sensors.map(sensor => {
    if (sensor.id === 'thread-observation' && sensor.status === 'observed') {
      return threadSensorBrief(sensor.data, sensor.actNow);
    }
    if (sensor.id === 'board' && sensor.status === 'observed') return `board: ${boardBrief(sensor.data as Parameters<typeof boardBrief>[0])} · act-now=${sensor.actNow ? 'yes' : 'no'}\n`;
    if (sensor.id === 'host-load' && sensor.status === 'observed') return hostLoadBrief(sensor.data as Parameters<typeof hostLoadBrief>[0], sensor.thresholds) + '\n';
    return `${sensor.id}: ${sensor.status === 'observed' ? (sensor.id === 'capacity' ? capacityBrief(sensor.data as Parameters<typeof capacityBrief>[0]) : sensor.id === 'flow' ? flowBrief(sensor.data as Parameters<typeof flowBrief>[0]) : timingBrief(sensor.id, sensor.data!)) ?? (keyNumbers(sensor.data).slice(0, 6).join(' ') || 'observed') : sensor.status} · act-now=${sensor.actNow === null ? 'unknown' : sensor.actNow ? 'yes' : 'no'}\n`;
  }).join('');

}
