import type { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { CliContext } from '../cli/cli-input.js';
import { discoverConfig } from '../config/config-discovery.js';
import { loadConfig } from '../config/config-file.js';
import { cliCommand } from './cli-command.js';
import { managementKey, recordManagementRun, stopManagement } from './management-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const receiptSchema = z.object({ run: z.object({
  runId: z.string().min(1),
  workflow: z.string(),
  status: z.string().min(1),
}) });

export async function startManagement({ values, output }: CliContext) {
  const { configPath, config, management, key } = managementConfiguration(values.config);
  const { execFileSync: execute } = await import('node:child_process');
  const run = await recordManagementRun(config, key, () => launch(execute, {
    ref: management.ref, configPath, key, params: management.params,
  }));
  output(run, () => `workflow: ${run.workflow}\nrun: ${run.runId}\nstatus: ${run.status}\n`);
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
  if (config.scheduling || config.workflow) throw new VerbRefusal('Remove scheduler and YAML workflow configuration before starting T3.');
  const key = managementKey(configPath);
  return { configPath, config, management, key };
}

function launch(execute: typeof execFileSync, { ref, configPath, key, params }: {
  ref: string; configPath: string; key: string; params: Record<string, string | number>;
}) {
  const [command, ...args] = cliCommand(['t3']);
  const result = execute(command, [
    ...args, 'workflow', 'start', '--key', key, '--json',
    '--input', JSON.stringify({ configPath, taskAdmission: new URL('./workflow-task-admission.js', import.meta.url).href, implementation: new URL('./workflow-implementation.js', import.meta.url).href, ci: new URL('./workflow-ci.js', import.meta.url).href, ...params }), ref,
  ], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  const { run } = receiptSchema.parse(JSON.parse(result));
  if (run.workflow !== ref) throw new Error('T3 returned a receipt for another workflow.');
  return run;
}
