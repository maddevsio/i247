import { projectBoard } from '../board/board.js';
import { hostLoadSensor } from './host-load.js';
import { flowSensor } from './flow.js';
import { telemetrySensors } from './telemetry-sensors.js';
import { z } from 'zod';
import { throttleCapacity } from '../throttle/throttle-runtime.js';
import { boardSensor } from './board-summary.js';
import { conflictsSensor } from './conflicts.js';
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
  'ready-intake': {
    defaultEnabled: false,
    schema: z.object({ issues: z.array(z.number()) }),
    read: (config: FactoryConfig, project: string) => ({ issues: projectBoard(config, project).unapprovedReady ?? [] }),
  },
  'local-findings': localFindingsSensor,
  'schedule-health': { defaultEnabled: false, schema: z.record(z.string(), z.json()), read: (config: FactoryConfig) => scheduleStatus(config) },
  conflicts: conflictsSensor,
};
