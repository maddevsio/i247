import { threadObservationSensor } from './thread-observation/sensor.js';
import { resolveBinding } from '../config/state/bindings.js';
import { assertProject } from '../config/project-identity.js';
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
  'thread-observation': { defaultEnabled: false, schema: telemetry, read: threadObservationSensor },
  'startup-friction': { schema: telemetry, read: (config: FactoryConfig, project: string) => {
  assertProject(config, project);
    const scheduling = config.scheduling;
    return scheduling ? startupIncoming(scheduling.command, resolveBinding(config, config.topology.coordinator).threadId) : startupFriction();
  } },
  'delivery-waste': { schema: telemetry, read: delivery.deliveryWaste },
  'lead-time': { schema: telemetry, read: leadTime },
  'ci-times': { schema: telemetry, read: ciTimes },
  'coordinator-turn-rate': { schema: telemetry, read: (config: FactoryConfig, project: string) => {
  assertProject(config, project);
    const scheduling = config.scheduling;
    return coordinatorTurnRate(scheduling?.command, resolveBinding(config, config.topology.coordinator).threadId);
  } },
  'message-load': { schema: telemetry, read: (config: FactoryConfig, project: string) => {
  assertProject(config, project);
    const scheduling = config.scheduling;
    return messageLoadIncoming(scheduling?.command, resolveBinding(config, config.topology.coordinator).threadId, config.communication.intents);
  } },
};
