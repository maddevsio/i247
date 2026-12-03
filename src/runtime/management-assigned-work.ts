import type { FactoryConfig } from '../config/config.js';
import { loadConfig } from '../config/file.js';
import { defaultSensorTimeoutMs } from '../config/sensor-config.js';
import { readThreadMetadata } from '../sensors/thread-observation/thread-reader.js';
import { queueCapacity } from './management-queue-scope.js';
import { readActiveImplementer } from './management-queue-state.js';
import { managementKey, managementStopped, readManagement, recordedManagementRun } from './management-state.js';
import { workflowRole } from './workflow-role.js';

export async function readManagementAssignedWork(path: string, run: string, role: string, pass: number) {
  const config = loadConfig(path);
  const capacity = queueCapacity(config);
  if (!capacity || role !== workflowRole(config, 'task.assign')) return null;

  const active = readManagement(config, path, database => {
    if (managementStopped(database) || recordedManagementRun(database, managementKey(path)) !== run) return null;
    return database.prepare(`
      SELECT a.issue, a.run, w.thread, w.environment FROM workflow_queue_task q JOIN workflow_assignment a ON a.run = q.run
      LEFT JOIN workflow_implementer w ON w.run = a.run
      WHERE q.parent = ? AND q.finished = 0 ORDER BY a.issue LIMIT ?
    `).all(run, capacity);
  });
  if (!active) return unavailable('Active queue assignments are unavailable');
  if (!active.length) return { status: 'observed', issue: null, reason: 'No active queue assignments' };
  const selected = active[(pass - 1) % active.length];
  const issue = Number(selected.issue);
  const threadId = selected.thread;
  if (typeof threadId !== 'string') return unavailable('The sampled assignment has no available implementer observation', issue);
  const sample = { assignmentRun: String(selected.run), threadId, environment: String(selected.environment) };
  const reading = await observeImplementer(config, issue, threadId);
  if (reading.status !== 'blocked') return reading;
  return readActiveImplementer(config, path, run, issue, sample)
    ? { ...reading, issue, sample: { ...sample, activeRunId: reading.activeRunId } }
    : unavailable('The sampled assignment or implementer binding is no longer active', issue);
}

export async function observeImplementer(config: FactoryConfig, issue: number, threadId: string) {
  const sensor = config.sensors?.['thread-observation'];
  if (!sensor?.enabled) return unavailable('Thread observation is disabled', issue);
  const observation = await readThreadMetadata('t3', {
    role: workflowRole(config, 'work.submit'), instance: `issue-${issue}`, threadId, bindingSource: 'workflow assignment',
  }, () => new Date().toISOString(), sensor.threadObservation?.freshnessMs, undefined, sensor.timeoutMs ?? defaultSensorTimeoutMs);
  const runtime = observation.queue.runtime;
  if (!runtime) return unavailable(observation.acquisitionReason, issue);
  if (runtime.activeRunId && runtime.pendingRuntimeRequests > 0) {
    return {
      status: 'blocked' as const, issue, activeRunId: runtime.activeRunId,
      reason: `T3 reports ${runtime.pendingRuntimeRequests} pending runtime request(s) on the assigned implementer’s active turn.`,
      next: 'Inspect the pending request with the assigned implementer. Escalate if it requires an owner decision.',
    };
  }
  return { status: 'observed' as const, issue, reason: 'The sampled implementer has no confirmed pending request on an active turn' };
}

function unavailable(reason: string, issue: number | null = null) {
  return { status: 'unavailable' as const, issue, reason };
}
