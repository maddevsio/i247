import type { SensorConfig } from '../config/sensor-config.js';

export function crossedThresholds(data: unknown, thresholds: SensorConfig['thresholds']) {
  return thresholds.flatMap(threshold => {
    let value: unknown = data;
    for (const key of threshold.path.split('.')) value = value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    return typeof value === 'number' && value > threshold.above ? [{ ...threshold, value }] : [];
  });
}
