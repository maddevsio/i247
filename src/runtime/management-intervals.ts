import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { workflowRole } from './workflow-role.js';

/** The legacy pair is retained in runtime receipts for already installed scenarios. */
export function managementIntervals(config: FactoryConfig) {
  const management = config.t3?.management;
  if (!management) return null;
  const legacy = management.intervals;
  const supervisorWaitMs = config.roles[config.topology.entrypoint].observationIntervalMs;
  if (!Object.values(config.roles).some(role => role.observationIntervalMs !== undefined)) return legacy ?? null;
  const coordinatorWaitMs = config.roles[workflowRole(config, 'task.assign')].observationIntervalMs;
  if (supervisorWaitMs === undefined && coordinatorWaitMs === undefined) return legacy ?? null;
  if (legacy || supervisorWaitMs === undefined || coordinatorWaitMs === undefined) {
    throw new VerbRefusal('Configure observationIntervalMs on both selected management roles, or use the legacy t3.management.intervals pair.');
  }
  return { supervisorWaitMs, coordinatorWaitMs };
}
