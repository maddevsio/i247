import { taskLabelEqual } from '../config/policy.js';
import { github } from '../pr/observation.js';
import { githubNotFound } from '../github/native.js';
import { workflowLaunchPin } from '../task/writer-release.js';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { managementIntervals } from './management-intervals.js';
import type { ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { CliContext } from '../cli/input.js';
import { discoverConfig } from '../config/discovery.js';
import { loadConfig } from '../config/file.js';
import { cliCommand } from './cli-command.js';
import { managementKey, stopManagement } from './management-state.js';
import { launchManagement } from './restart-management.js';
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
  if (config.workflow?.management) verifyActiveLabel(config.githubReadiness!);
  const execute = await workflowExecutor();
  const run = await launchManagement(config, configPath, key, launchKey => launchWorkflow(execute, {
    ref: management.ref, configPath, key: launchKey, params: { ...management.params, project },
  }), workflowLaunchPin());
  output(run, () => {
    const next = run.status === 'paused'
      ? `next: inspect the paused run in the same T3 environment. If role resolution failed before the launch receipt was recorded, run t3 workflow resume ${JSON.stringify(run.runId)}.\n`
      : '';
    return `workflow: ${run.workflow}\nrun: ${run.runId}\nstatus: ${run.status}\n${next}`;
  });
}

const labelReceipt = z.object({ name: z.string().min(1) });
const labelCollection = z.array(labelReceipt);

function verifyActiveLabel(settings: NonNullable<ReturnType<typeof loadConfig>['githubReadiness']>) {
  const label = settings.issueStateLabels!['in-progress']!.name;
  const field = 'githubReadiness.issueStateLabels.in-progress.name';
  const endpoint = `repos/${settings.repository}/labels`;
  let found;
  try {
    found = observeActiveLabel(endpoint, label);
  } catch (error) {
    throw new VerbRefusal(`${field}: Could not verify label "${label}" in ${settings.repository}. Restore GitHub read access and retry start. ${String(error)}`);
  }
  if (!found) throw new VerbRefusal(`${field}: Label "${label}" is missing in ${settings.repository}. Run i247 config labels or correct the configured name.`);
}

function observeActiveLabel(endpoint: string, label: string) {
  try {
    const receipt = labelReceipt.parse(github(`${endpoint}/${encodeURIComponent(label)}`));
    if (!taskLabelEqual(receipt.name, label)) throw new Error('GitHub returned another label');
    return true;
  } catch (error) {
    if (!githubNotFound(error)) throw error;
    // A private or inaccessible repository can also produce a 404.
    labelCollection.parse(github(`${endpoint}?per_page=1`));
    return false;
  }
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
