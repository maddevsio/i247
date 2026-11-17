import { hostLoadSensor } from './host-load.js';
import { flowSensor } from './flow.js';
import { telemetrySensors } from './telemetry-sensors.js';
import { z } from 'zod';
import { throttleCapacity } from '../throttle/throttle-runtime.js';
import { boardSensor } from './board-summary.js';
import { conflictHotspots } from '../quality/conflict-hotspots.js';
import type { FactoryConfig } from '../config/config.js';
import { localFindingsSensor } from './local-findings.js';
import { scheduleStatus } from '../schedules/schedule-observations.js';

/** Adapters keep observation in the existing owners. */
export const builtinSensors = {
  ...telemetrySensors,
  'host-load': hostLoadSensor,
  flow: flowSensor,
  capacity: {
    schema: z.object({ products: z.array(z.json()) }).catchall(z.json()),
    read: (config: FactoryConfig, project: string) => throttleCapacity(config, project),
  },
  board: boardSensor,
  'local-findings': localFindingsSensor,
  'schedule-health': { defaultEnabled: false, schema: z.record(z.string(), z.json()), read: (config: FactoryConfig) => scheduleStatus(config) },
  conflicts: {
    schema: z.object({ since: z.string(), files: z.array(z.object({ file: z.string(), count: z.number() })) }),
    read: (config: FactoryConfig) => conflictHotspots('1d', config.root),
  },
};
