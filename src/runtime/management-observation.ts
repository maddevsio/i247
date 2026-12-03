import type { FactoryConfig } from '../config/config.js';
import { defaultSensorTimeoutMs } from '../config/sensor-config.js';
import { readThreadMetadata } from '../sensors/thread-observation/thread-reader.js';
import { runWorkflowCheck } from './workflow-check-process.js';
import { selectedConfigSource } from '../config/source.js';
import { optionalConfiguredValue } from '../config/environment-reference.js';
import { readRoleContextBudget } from '../sensors/thread-observation/role-budget.js';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { authorize } from '../config/authorization.js';
import { queueCapacity, workflowTaskParent } from './management-queue-scope.js';
import { matchesActiveImplementer, readActiveImplementer, type SampledImplementer } from './management-queue-state.js';
import { workflowRole } from './workflow-role.js';
import { loadConfig } from '../config/file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { notifyWorkflowEvent } from '../notifications/workflow-notification.js';
import { hostLoadSensor } from '../sensors/host-load.js';
import { cliCommand } from './cli-command.js';
import { confirmRoleFact, hostObservation, managementFactInput, nextRoleFact, pendingOwnerQuestions, readStoredRoleFact, recordOwnerQuestionStatus, recordRoleFact, roleChannel, writeRoleFact, type ManagementAudience } from './management-facts.js';
import { crossedThresholds } from '../sensors/sensor-threshold.js';
import { activeManagementPolicy } from './active-management-policy.js';
import { updateManagement, currentManagementRun, managementKey, readWorkflowTaskState, type WorkflowAssignment, type WorkflowCandidate, managementStopped, readManagement, recordedManagementRun } from './management-state.js';
import { observeReadyWork } from '../sensors/flow-ready.js';
import { verifyActiveManagementRun } from './workflow-receipts.js';
import { managementRoute } from '../task/workflow-task-admission.js';
import { requireReleasedWriter } from '../task/writer-release.js';

const wakeReceipt = managementFactInput.extend({ run: z.string().min(1) });

export function readManagementHostObservation() {
  const source = 'host-load' as const;
  const observedAt = new Date().toISOString();
  try {
    const { load5 } = hostLoadSensor.schema.parse(hostLoadSensor.read());
    return { source, observedAt, load5, reason: load5 === null ? 'host load unavailable' : null };
  } catch {
    return { source, observedAt, load5: null, reason: 'host load observation failed' };
  }
}

function observationConfigPath() {
  const path = process.env.I247_WORKFLOW_CONFIG;
  if (!path) throw new VerbRefusal('Configure I247_WORKFLOW_CONFIG in the T3 server environment.');
  return path;
}

async function observationTarget(audience: ManagementAudience, path: string) {
  const config = loadConfig(path);
  const target = config.t3?.management;
  if (!target?.intervals) throw new VerbRefusal('Management observation requires a configured continuous role cycle.');
  requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
  const key = managementKey(path);
  const { run, supervisor, coordinator } = await managementRoute(path);
  if (![supervisor.role, coordinator.role].includes(audience)) {
    throw new VerbRefusal('Observation audience is not a configured continuous role.');
  }
  await verifyActiveManagementRun(run, target.ref);
  return { config, key, run, workflow: target.ref };
}

export async function observeManagementRole(input: unknown) {
  const fact = managementFactInput.parse(input);
  const { config, key, run } = await observationTarget(fact.audience, observationConfigPath());
  const observation = await recordRoleFact(config, key, run, fact, readManagementHostObservation);
  return { ...fact, run, observation: hostObservation.parse(observation) };
}

export async function notifyManagementObservation(input: unknown, sourceRun: string) {
  const fact = wakeReceipt.parse(input);
  const path = observationConfigPath();
  const { config, run } = await observationTarget(fact.audience, path);
  if (run !== fact.run) throw new VerbRefusal('Notification does not match the active observation run.');
  const retained = readStoredRoleFact(config, path, run, fact);
  if (retained === 'retired') return { id: null, status: 'retired' as const };
  const saved = hostObservation.parse(retained);
  return notifyWorkflowEvent(config, path, {
    type: 'observer-fact', payload: { factId: fact.id, audience: fact.audience, load5: saved.load5 },
  }, [run, fact.audience, fact.id], sourceRun, saved.observedAt);
}

export async function wakeManagementRole(input: unknown) {
  const fact = wakeReceipt.parse(input);
  return wakeConfiguredManagementRole(observationConfigPath(), fact);
}

export async function wakeConfiguredManagementRole(path: string, fact: { audience: ManagementAudience; id: string; run: string }) {
  const { config, key, run, workflow } = await observationTarget(fact.audience, path);
  if (!await confirmRoleFact(config, key, fact.run, fact)) return true;
  const channel = roleChannel(run, fact.audience);
  const [command, ...prefix] = cliCommand(['t3']);
  const { execFile } = await import('node:child_process');
  await promisify(execFile)(command, [...prefix, 'workflow', 'signal', '--workflow', workflow, '--channel', channel,
    '--id', `${channel}-${fact.id}`, JSON.stringify(fact.id)], { encoding: 'utf8', timeout: 30000 });
  return true;
}

export function readManagementRolePass(path: string, run: string, audience: ManagementAudience) {
  const config = loadConfig(path);
  return nextRoleFact(config, managementKey(path), run, audience, config.workflow?.management ? 'ordinary' : 'all');
}

export function readManagementOwnerQuestions(path: string, run: string, audience: ManagementAudience) {
  return pendingOwnerQuestions(loadConfig(path), path, run, audience);
}

export async function readManagementBlocker(path: string, run: string, audience: ManagementAudience) {
  const { stopped, fact } = await nextRoleFact(loadConfig(path), managementKey(path), run, audience, 'blockers');
  const blocker = fact?.observation;
  return { stopped, blocker: blocker?.source === 'management-report' ? {
    id: fact!.id, issue: blocker.issue, report: blocker.report,
  } : null };
}

export function acknowledgeManagementRolePass(path: string, run: string, audience: ManagementAudience, id: string, requireRunning = false) {
  return confirmRoleFact(loadConfig(path), managementKey(path), run, { audience, id }, requireRunning ? 'acknowledge-running' : 'acknowledge');
}

export function policyHostObservation(path: string, revision: number, retained?: z.infer<typeof hostObservation>) {
  const config = loadConfig(path);
  const active = activeManagementPolicy(config, path, revision)!;
  const observation = retained ?? readManagementHostObservation();
  const threshold = active.above === null ? [] : [{ path: 'load5', above: active.above }];
  return { ...observation, revision, above: active.above, crossed: crossedThresholds(observation, threshold).length > 0 };
}

export function managementContextSettings(path: string) {
  const config = loadConfig(path);
  const budget = config.t3?.management?.contextBudget ?? { workTokens: 16_000, reserveTokens: 8_000, freshMs: 60_000 };
  const selected = config.sensors?.['thread-observation']?.threadObservation?.contextSourcePath;
  const configured = optionalConfiguredValue(selected, selectedConfigSource(config));
  let sourcePath = '';
  if (configured) sourcePath = resolve(config.root, configured);
  else if (selected === undefined) sourcePath = join(process.env.T3CODE_HOME || join(homedir(), '.t3'), 'userdata', 'statev2.sqlite');
  return { ...budget, sourcePath };
}

// Retained v18 workflows can start against the upgraded runtime before scenarios are reinstalled.
export function managementRoleContext(path: string, audience: ManagementAudience, thread: string) {
  return readRoleContextBudget(audience, thread, managementContextSettings(path));
}

/** Unknown observations preserve the last known readiness period. */
export function observeCoordinatorFlow(path: string, run: string, recorded: readonly number[]): ReturnType<typeof checkCoordinatorFlow>;
export function observeCoordinatorFlow(path: string, run: string, recorded: readonly number[], signal: AbortSignal): Promise<ReturnType<typeof checkCoordinatorFlow>>;
export function observeCoordinatorFlow(path: string, run: string, recorded: readonly number[], signal?: AbortSignal) {
  if (signal) return runWorkflowCheck<ReturnType<typeof checkCoordinatorFlow>>(new URL(import.meta.url), 'observeCoordinatorFlow', [path, run, recorded], signal);
  return checkCoordinatorFlow(path, run, recorded);
}

function checkCoordinatorFlow(path: string, run: string, recorded: readonly number[]) {
  try {
    const config = loadConfig(path);
    const key = managementKey(path);
    const assignments = () => readManagement(config, path, database => {
      if (managementStopped(database)) return 'stopped' as const;
      if (recordedManagementRun(database, key) !== run) return null;
      // Historical assignment receipts remain after the owning run or delivery ends.
      const active = database.prepare(`
        SELECT assignment.issue FROM workflow_assignment assignment
        WHERE assignment.run = ? AND NOT EXISTS (
          SELECT 1 FROM workflow_delivery delivery WHERE delivery.run = assignment.run AND delivery.completed = 1
        )
      `).all(run);
      return new Set(active.map(row => Number(row.issue)));
    });
    const before = assignments();
    const stopped = { stopped: true, wouldWake: [], recorded };
    if (before === 'stopped') return stopped;
    if (!before || config.sensors?.flow?.enabled === false) return null;
    const flow = observeReadyWork(config, before);
    const after = assignments();
    if (after === 'stopped') return stopped;
    if (!flow || !isDeepStrictEqual(before, after)) return null;
    const states = new Map(flow.states);
    const wouldWake = flow.states.filter(([issue, ready]) => ready === true && !recorded.includes(issue)).map(([issue]) => issue);
    const retained = recorded.filter(issue => states.get(issue) !== false && (states.has(issue) || !flow.complete));
    return { stopped: false, wouldWake, recorded: [...new Set([...retained, ...wouldWake])] };
  } catch {
    return null;
  }
}

type ManagementReport = {
  run: string; issue: number; role: string; sessionId: string; id: string; action: 'handoff' | 'escalate'; report: string; sample?: SampledImplementer & { activeRunId: string };
};

export async function routeManagementReport(path: string, turn: ManagementReport) {
  const config = loadConfig(path);
  const key = managementKey(path);
  const issue = turn.issue;
  if (!managementIssueAllowed(config, path, issue, turn.run) || await currentManagementRun(config, key) !== turn.run) {
    throw new VerbRefusal('A management report requires the current owner-selected issue and run.');
  }
  requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
  const supervisor = config.topology.entrypoint;
  const coordinator = workflowRole(config, 'task.assign');
  const actor = { role: turn.role, sessionId: turn.sessionId };
  if (turn.role === supervisor) {
    authorize(config, actor, 'supervision.read');
    if (turn.action === 'escalate') return notifyOwnerQuestion(config, path, key, turn);
  } else {
    if (turn.role !== coordinator || turn.action !== 'escalate') throw new VerbRefusal('This role cannot route that management report.');
    authorize(config, actor, 'task.assign');
  }
  return recordRoutedReport(config, key, turn, turn.role === supervisor ? coordinator : supervisor);
}

async function recordRoutedReport(config: FactoryConfig, key: string, turn: ManagementReport, audience: string) {
  const { run, issue, sample, report } = turn;
  const identity = sample ? ['sampled-blocker', run, issue, sample.assignmentRun, sample.threadId, sample.environment, sample.activeRunId, report.trim().replace(/\s+/g, ' ')] : [turn.role, turn.id];
  const id = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const fact = { audience, id };
  const read = () => ({ source: 'management-report' as const, observedAt: new Date().toISOString(), issue, report });
  if (!sample) await recordRoleFact(config, key, run, fact, read);
  else await updateManagement(config, key, database => {
    if (!matchesActiveImplementer(database, key, run, issue, sample)) {
      throw new VerbRefusal('The sampled assignment or implementer binding is no longer active.');
    }
    return writeRoleFact(database, run, fact, read);
  });
  return { id, status: 'recorded' };
}

async function notifyOwnerQuestion(config: FactoryConfig, path: string, key: string, turn: ManagementReport) {
  const { run, role, issue } = turn;
  const report = turn.report.trim();
  const id = createHash('sha256').update(JSON.stringify(['owner-question', issue, report])).digest('hex');
  const fact = { id, audience: role };
  await recordRoleFact(config, key, run, fact, () => ({
    source: 'owner-question', observedAt: new Date().toISOString(), issue, report, status: 'unknown',
  }));
  const receipt = await notifyWorkflowEvent(config, path, {
    type: 'management-escalation', payload: { issue, report },
  }, [run, role, id], run);
  await recordOwnerQuestionStatus(config, key, run, fact, receipt.status);
  return receipt;
}

export function managementReportLanguage(path: string) {
  return loadConfig(path).language;
}

export async function recordManagementTaskOutcome(path: string, assignment: WorkflowAssignment,
  result: { candidate: WorkflowCandidate } | { reason: string }) {
  const config = loadConfig(path);
  const { parent } = workflowTaskParent(assignment.run);
  if (!managementIssueAllowed(config, path, assignment.issue, parent)) {
    throw new VerbRefusal('A task outcome requires the current owner-selected issue.');
  }
  const audience = 'reason' in result && config.workflow?.management
    ? config.workflow.management.escalations.taskBlocked : workflowRole(config, 'task.assign');
  const { issue, requirements } = assignment;
  await recordRoleFact(config, managementKey(path), parent, { audience, id: `task-${issue}-outcome` }, () => {
    const observedAt = new Date().toISOString();
    return 'candidate' in result
      ? { source: 'delivery-ready', observedAt, issue, requirements, ...result.candidate }
      : { source: 'management-report', observedAt, issue, report: result.reason };
  });
  return true;
}

function managementIssueAllowed(config: ReturnType<typeof loadConfig>, path: string, issue: number, parent: string) {
  if (config.t3?.management?.params.issue === issue) return true;
  if (!queueCapacity(config)) return false;
  const recorded = readWorkflowTaskState(config, path, issue);
  return recorded !== null && workflowTaskParent(recorded.assignment.run).parent === parent;
}

export function readManagementQueueIssue(path: string, run: string) {
  const config = loadConfig(path);
  if (!queueCapacity(config)) return null;
  return readManagement(config, path, database => {
    if (managementStopped(database) || recordedManagementRun(database, managementKey(path)) !== run) return null;
    const row = database.prepare(`
      SELECT a.issue FROM workflow_queue_task q JOIN workflow_assignment a ON a.run = q.run
      WHERE q.parent = ? AND q.finished = 0 ORDER BY a.issue LIMIT 1
    `).get(run);
    return row ? Number(row.issue) : null;
  });
}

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

async function observeImplementer(config: FactoryConfig, issue: number, threadId: string) {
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
