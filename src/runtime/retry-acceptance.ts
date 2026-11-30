import { realpathSync } from 'node:fs';
import type { CliContext } from '../cli/cli-input.js';
import { loadConfig } from '../config/config-file.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { acceptanceRetryKey, acceptanceRetryReady } from '../publication/workflow-decisions.js';
import { assignWorkflowTask } from '../task/workflow-task-admission.js';
import { requireReleasedWriter, workflowLaunchPin } from '../task/writer-release.js';
import { managementKey, recordWorkflowOperation } from './management-state.js';
import { launchWorkflow, workflowExecutor } from './start-management.js';

export async function retryAcceptance({ values, output }: CliContext) {
  if (!values.config) throw new VerbRefusal('Select the existing workflow installation with --config.');
  const path = realpathSync(values.config);
  const config = loadConfig(path);
  const contract = config.githubReadiness;
  if (!contract || !config.t3?.management) throw new VerbRefusal('Acceptance retry requires a configured T3 installation and GitHub project.');
  const issue = githubNumberSchema.parse(Number(values.issue));
  const candidate = { repository: contract.repository, pr: githubNumberSchema.parse(Number(values.pr)), head: commitShaSchema.parse(values.sha) };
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
