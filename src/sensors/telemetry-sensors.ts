import { z } from 'zod';
import { startupIncoming, startupFriction } from './startup-friction.js';
import { coordinatorTurnRate } from './coordinator-turn-rate.js';
import type { FactoryConfig } from '../config/config.js';
import { leadTime } from './lead-time.js';
import { ciTimes } from './ci-times.js';
import * as delivery from './delivery-waste.js';
import { messageLoadIncoming } from './message-load.js';

const telemetry = z.record(z.string(), z.json());

/** Telemetry adapters share the registry contract, retaining their owning readers. */
export const telemetrySensors = {
  'startup-friction': { schema: telemetry, read: (config: FactoryConfig, project: string) => {
    const scheduling = config.projects[project].scheduling;
    return scheduling ? startupIncoming(scheduling.command, scheduling.threads.coordinator) : startupFriction();
  } },
  'delivery-waste': { schema: telemetry, read: delivery.deliveryWaste },
  'lead-time': { schema: telemetry, read: leadTime },
  'ci-times': { schema: telemetry, read: ciTimes },
  'coordinator-turn-rate': { schema: telemetry, read: (config: FactoryConfig, project: string) => {
    const scheduling = config.projects[project].scheduling;
    return coordinatorTurnRate(scheduling?.command, scheduling?.threads.coordinator);
  } },
  'message-load': { schema: telemetry, read: (config: FactoryConfig, project: string) => {
    const scheduling = config.projects[project].scheduling;
    return messageLoadIncoming(scheduling?.command, scheduling?.threads.coordinator, config.projects[project].communication.intents);
  } },
};
