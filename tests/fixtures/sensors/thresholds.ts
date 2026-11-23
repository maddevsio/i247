import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { configuration } from '../config-fixture.js';

export function configWithSensorThresholds(sensor: string, thresholds: Readonly<Record<string, number>>) {
  const config = configuration();
  config.sensors = {
    [sensor]: sensorConfigSchema.parse({
      thresholds: Object.entries(thresholds).map(([path, above]) => ({ path, above })),
    }),
  };
  return config;
}
