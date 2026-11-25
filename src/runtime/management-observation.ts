import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { hostLoadSensor } from '../sensors/host-load.js';
import { cliCommand } from './cli-command.js';
import { confirmRoleFact, hostObservation, managementFactInput, nextRoleFact, recordRoleFact, roleChannel, type ManagementAudience } from './management-facts.js';
import { crossedThresholds } from '../sensors/sensor-threshold.js';
import { activeManagementPolicy } from './active-management-policy.js';
import { managementKey } from './management-state.js';
import { verifyActiveManagementRun } from './workflow-receipts.js';
import { managementRoute } from '../task/workflow-task-admission.js';
import { requireReleasedWriter } from '../task/writer-release.js';

const execute = promisify(execFile);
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

export async function wakeManagementRole(input: unknown) {
  const fact = wakeReceipt.parse(input);
  return wakeConfiguredManagementRole(observationConfigPath(), fact);
}

export async function wakeConfiguredManagementRole(path: string, fact: { audience: ManagementAudience; id: string; run: string }) {
  const { config, key, run, workflow } = await observationTarget(fact.audience, path);
  await confirmRoleFact(config, key, fact.run, fact);
  const channel = roleChannel(run, fact.audience);
  const [command, ...prefix] = cliCommand(['t3']);
  await execute(command, [...prefix, 'workflow', 'signal', '--workflow', workflow, '--channel', channel,
    '--id', `${channel}-${fact.id}`, JSON.stringify(fact.id)], { encoding: 'utf8', timeout: 30000 });
  return true;
}

export function readManagementRolePass(path: string, run: string, audience: ManagementAudience) {
  return nextRoleFact(loadConfig(path), managementKey(path), run, audience);
}

export function acknowledgeManagementRolePass(path: string, run: string, audience: ManagementAudience, id: string) {
  return confirmRoleFact(loadConfig(path), managementKey(path), run, { audience, id }, true);
}

export function policyHostObservation(path: string, revision: number, retained?: z.infer<typeof hostObservation>) {
  const config = loadConfig(path);
  const active = activeManagementPolicy(config, path, revision)!;
  const observation = retained ?? readManagementHostObservation();
  const threshold = active.above === null ? [] : [{ path: 'load5', above: active.above }];
  return { ...observation, revision, above: active.above, crossed: crossedThresholds(observation, threshold).length > 0 };
}
