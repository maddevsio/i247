import { coordinatorTurnRate } from './coordinator-turn-rate.js';
import { leadTime } from './lead-time.js';
import { ciTimes } from './ci-times.js';
import { z } from 'zod';
import { throttleCapacity } from '../throttle/throttle-runtime.js';
import { projectBoard } from '../board/board.js';
import { conflictHotspots } from '../quality/conflict-hotspots.js';
import type { FactoryConfig } from '../config/config.js';


const telemetry = z.record(z.string(), z.json());

/** Adapters keep observation in the existing owners. */
export const builtinSensors = {
  'lead-time': { schema: telemetry, read: leadTime },
  'ci-times': { schema: telemetry, read: ciTimes },
  'coordinator-turn-rate': {
    schema: telemetry,
    read: () => coordinatorTurnRate(),
  },
  capacity: {
    schema: z.object({ products: z.array(z.json()) }).catchall(z.json()),
    read: (config: FactoryConfig, project: string) => throttleCapacity(config, project),
  },
  board: {
    schema: z.object({ tasks: z.number(), actionable: z.number() }),
    read: (config: FactoryConfig, project: string) => {
      const board = projectBoard(config, project);
      return { tasks: board.tasks.length, actionable: board.actionable.length };
    },
  },
  conflicts: {
    schema: z.object({ since: z.string(), files: z.array(z.object({ file: z.string(), count: z.number() })) }),
    read: (config: FactoryConfig, project: string) => conflictHotspots('1d', config.projects[project].root),
  },
};
