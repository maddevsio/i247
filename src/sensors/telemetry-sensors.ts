import { z } from 'zod';
import { startupFriction } from './startup-friction.js';
import { coordinatorTurnRate } from './coordinator-turn-rate.js';
import { leadTime } from './lead-time.js';
import { ciTimes } from './ci-times.js';

const telemetry = z.record(z.string(), z.json());

/** Telemetry adapters share the registry contract, retaining their owning readers. */
export const telemetrySensors = {
  'startup-friction': { schema: telemetry, read: () => startupFriction() },
  'lead-time': { schema: telemetry, read: leadTime },
  'ci-times': { schema: telemetry, read: ciTimes },
  'coordinator-turn-rate': { schema: telemetry, read: () => coordinatorTurnRate() },
};
