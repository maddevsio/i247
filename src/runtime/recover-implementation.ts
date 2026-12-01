import { configuredWorkflowOperation } from './workflow-operation-input.js';
import { z } from 'zod';
import type { CliContext } from '../cli/cli-input.js';
import { authorize } from '../config/authorization.js';
import { workflowRole } from './workflow-role.js';
import { loadConfig } from '../config/config-file.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { implementationRoute, verifyWorkflowPull } from '../task/workflow-implementation.js';
import { assignWorkflowTask, assertCurrentWorkflowScope, waitForManagementLaunch } from '../task/workflow-task-admission.js';
import { assertApprovedImplementationRecoveryScope, recoverImplementationScope } from '../task/recover-implementation-scope.js';
import { requireReleasedWriter, requireWorkflowWriter } from '../task/writer-release.js';
import { ManagementLaunchReceiptPending, assignmentRun, currentManagementRun, readManagement, managementKey, readWorkflowTaskState, recordWorkflowCandidate, type WorkflowAssignment, type WorkflowThread } from './management-state.js';
import { launchRecordedWorkflowOperation } from './start-management.js';
import { readImplementationRecovery, verifyImplementationRecoveryAgent } from './workflow-receipts.js';

interface Recovery {
  configPath: string;
  assignment: WorkflowAssignment;
  worker: WorkflowThread;
  requirements: string;
}

const submissionSchema = z.object({ pr: githubNumberSchema, head: commitShaSchema });
const requirementsSchema = z.string().regex(/^[a-f0-9]{64}$/);

function operationKey(input: Recovery) {
  return `i247-recover-implementation/${input.assignment.run}`;
}

export async function recoverImplementation({ values, output }: CliContext) {
  const { path: configPath, config, contract, issue } = configuredWorkflowOperation(values, 'Implementation recovery');
  requireReleasedWriter(contract.testFixture, configPath);
  const session = values.session;
  if (!session) throw new VerbRefusal('Implementation recovery requires the bound coordinator session.');
  authorize(config, { role: workflowRole(config, 'task.assign'), sessionId: session }, 'task.assign');
  const key = managementKey(configPath);
  const coordinator = readManagement(config, configPath, database =>
    database.prepare('SELECT thread FROM workflow_coordinator WHERE run = ?').get(assignmentRun(database, key))?.thread);
  if (coordinator !== session) throw new VerbRefusal('Implementation recovery belongs to the bound coordinator.');
  const requirements = requirementsSchema.parse(values.sha);
  const stored = readWorkflowTaskState(config, configPath, issue, true);
  if (!stored?.threadId || !stored.environment || stored.candidate) {
    throw new VerbRefusal('Implementation recovery requires an active assignment with a bound worker and no candidate.');
  }
  const input = { configPath, assignment: stored.assignment, worker: { threadId: stored.threadId, environment: stored.environment }, requirements };
  const previous = await currentManagementRun(config, key, operationKey(input)).catch((error: unknown) => {
    if (!(error instanceof ManagementLaunchReceiptPending)) throw error;
    return null;
  });
  if (previous) {
    output({ runId: previous }, () => `Recovery already requested: ${previous}\n`);
    return;
  }
  if (input.assignment.requirements === requirements) {
    throw new VerbRefusal('Implementation recovery requires a fresh approved queue scope.');
  }
  assertApprovedImplementationRecoveryScope(configPath, issue, requirements);
  await readImplementationRecovery(input.assignment.run, input.worker);
  const { assignment, worker } = input;
  const run = await launchRecordedWorkflowOperation(config, {
    configPath, ref: 'i247-recover-implementation', key: operationKey(input), params: { assignment, worker, requirements },
  });
  output(run, () => `Recovery requested: ${run.runId}\n`);
}

async function verifyRun(input: Recovery, run: string) {
  const config = loadConfig(input.configPath);
  const key = managementKey(input.configPath);
  if (await waitForManagementLaunch(config, input.configPath, operationKey(input)) !== run) {
    throw new VerbRefusal('Implementation recovery does not match the recorded T3 run.');
  }
  await requireWorkflowWriter(config, input.configPath, run, 'i247-recover-implementation');
  return { config, key };
}

export async function beginImplementationRecovery(input: Recovery, run: string) {
  await verifyRun(input, run);
  const assignment = await recoverImplementationScope(input.configPath, input.assignment, input.worker, input.requirements);
  const { repository, base, branch } = implementationRoute(input.configPath, assignment.issue);
  return { assignment, repository, base, branch };
}

export async function finishImplementationRecovery(input: Recovery, run: string, assignment: WorkflowAssignment, submitted: unknown) {
  const { config, key } = await verifyRun(input, run);
  const receipt = submissionSchema.parse(await verifyImplementationRecoveryAgent(run, input.worker));
  const candidate = submissionSchema.parse(submitted);
  if (candidate.pr !== receipt.pr || candidate.head !== receipt.head
    || assignment.run !== input.assignment.run || assignment.issue !== input.assignment.issue || assignment.requirements !== input.requirements) {
    throw new VerbRefusal('Recovered candidate differs from the authorized assignment or T3 receipt.');
  }
  assertCurrentWorkflowScope(await assignWorkflowTask(input.configPath, assignment.issue, true), assignment, 'recovered implementation submission');
  const route = implementationRoute(input.configPath, assignment.issue);
  verifyWorkflowPull(route, assignment.issue, candidate);
  return recordWorkflowCandidate(config, key, assignment, input.worker, { repository: route.repository, ...candidate });
}
