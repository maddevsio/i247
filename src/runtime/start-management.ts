import { workflowLaunchPin } from '../task/writer-release.js';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { managementIntervals } from './management-intervals.js';
import type { ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { CliContext } from '../cli/cli-input.js';
import { discoverConfig } from '../config/config-discovery.js';
import { loadConfig } from '../config/config-file.js';
import { cliCommand } from './cli-command.js';
import { managementKey, recordManagementRun, recordWorkflowOperation, stopManagement } from './management-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const receiptSchema = z.object({ run: z.object({
  runId: z.string().min(1),
  workflow: z.string(),
  status: z.string().min(1),
}) });

export async function startManagement({ values, output }: CliContext) {
  if (values.issue || values.pr || values.sha) throw new VerbRefusal('--issue, --pr and --sha require --mode retry-acceptance or recover-decision');
  const { configPath, config, management, key } = managementConfiguration(values.config);
  if (Object.values(config.roles).some(role => role.sensors)) {
    const { validateRoleSensorLists } = await import('./management-sensors.js');
    validateRoleSensorLists(config);
  }
  t3Environment(config);
  const project = t3Project(config);
  managementIntervals(config);
  const execute = await workflowExecutor();
  const run = await recordManagementRun(config, key, () => launchWorkflow(execute, {
    ref: management.ref, configPath, key, params: { ...management.params, project },
  }), workflowLaunchPin());
  output(run, () => {
    const next = run.status === 'paused'
      ? `next: inspect the paused run in the same T3 environment. If role resolution failed before the launch receipt was recorded, run t3 workflow resume ${JSON.stringify(run.runId)}.\n`
      : '';
    return `workflow: ${run.workflow}\nrun: ${run.runId}\nstatus: ${run.status}\n${next}`;
  });
}

export async function stopInstallation({ values, output }: CliContext) {
  const { config, key } = managementConfiguration(values.config);
  await stopManagement(config, key);
  output({ stopped: true }, () => 'STOP is active.\n');
}

function managementConfiguration(path: string | undefined) {
  const selected = path ?? discoverConfig();
  if (!selected) throw new VerbRefusal('No i247.yaml exists. Run i247 hello.');
  const configPath = realpathSync(resolve(selected));
  const config = loadConfig(configPath);
  const management = config.t3?.management;
  if (!management) throw new VerbRefusal('Configure t3.management before starting i247.');
  if (config.scheduling) throw new VerbRefusal('Remove scheduler configuration before starting T3.');
  const key = managementKey(configPath);
  return { configPath, config, management, key };
}

type WorkflowExecutor = (command: string, args: string[], options: ExecFileSyncOptionsWithStringEncoding) => string;

export async function workflowExecutor(): Promise<WorkflowExecutor> {
  const { execFileSync: execute } = await import('node:child_process');
  return execute;
}

export async function launchRecordedWorkflowOperation(config: ReturnType<typeof loadConfig>, input: Parameters<typeof launchWorkflow>[1]): Promise<z.infer<typeof receiptSchema>['run']> {
  const execute = await workflowExecutor();
  return recordWorkflowOperation(config, managementKey(input.configPath), input.key,
    () => launchWorkflow(execute, input), workflowLaunchPin());
}

export function launchWorkflow(execute: WorkflowExecutor, { ref, configPath, key, params }: {
  ref: string; configPath: string; key: string; params: Record<string, unknown>;
}) {
  const [command, ...args] = cliCommand(['t3']);
  const result = execute(command, [
    ...args, 'workflow', 'start', '--key', key, '--json',
    '--input', JSON.stringify({
      ...params, configPath,
      runtimeRoot: new URL('./', import.meta.url).href,
      launcherPath: fileURLToPath(new URL('../../bin/i247.mjs', import.meta.url)),
    }), ref,
  ], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  const { run } = receiptSchema.parse(JSON.parse(result));
  if (run.workflow !== ref) throw new Error('T3 returned a receipt for another workflow.');
  return run;
}
