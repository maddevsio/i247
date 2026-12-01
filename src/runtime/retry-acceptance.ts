import { workflowOperationInput } from './workflow-operation-input.js';
import type { CliContext } from '../cli/cli-input.js';
import { acceptanceRetryKey, acceptanceRetryReady } from '../publication/workflow-decisions.js';
import { assignWorkflowTask } from '../task/workflow-task-admission.js';
import { requireReleasedWriter, workflowLaunchPin } from '../task/writer-release.js';
import { managementKey, recordWorkflowOperation } from './management-state.js';
import { launchWorkflow, workflowExecutor } from './start-management.js';

export async function retryAcceptance({ values, output }: CliContext) {
  const { path, config, contract, issue, candidate } = workflowOperationInput(values, 'Acceptance retry');
  requireReleasedWriter(contract.testFixture, path);
  const assignment = await assignWorkflowTask(path, issue);
  const { base, tested } = await acceptanceRetryReady(path, assignment, candidate);
  const revision = { base, tested };
  const operation = acceptanceRetryKey(assignment, candidate, revision);
  const execute = await workflowExecutor();
  const run = await recordWorkflowOperation(config, managementKey(path), operation, () => launchWorkflow(execute, {
    ref: 'i247-retry-acceptance', configPath: path, key: operation, params: { assignment, candidate, revision },
  }), workflowLaunchPin());
  output(run, () => `workflow: ${run.workflow}\nrun: ${run.runId}\nstatus: ${run.status}\n`);
}
