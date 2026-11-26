import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { runtimeCommand } from './harness-runtime.js';
import { loadConfig } from '../config/config-file.js';
import { inspectWorkflowUpgrade, migrateWorkflowDatabase, workflowDatabasePath } from '../config/state/workflow-migrations.js';
import { managementKey } from './management-state.js';

/** The prepared release owns the schema it will use after activation. */
export function prepareRuntimeState(release: string, config: string, run: typeof runtimeCommand) {
  const entry = join('dist', 'runtime', basename(fileURLToPath(new URL('./prepare-runtime-state-main.js', import.meta.url))));
  if (!existsSync(join(release, entry))) return;
  try {
    run('node', [entry, resolve(config)], release, process.env);
  } catch (error) {
    const failure = `Workflow SQLite migration failed for ${resolve(config)}`;
    const refusal = error instanceof Error && typeof error.cause === 'string' ? error.cause.trim() : '';
    throw new Error(refusal ? `${failure}: ${refusal}` : failure, { cause: error });
  }
}

export async function prepareWorkflowState(configPath: string) {
  const config = loadConfig(configPath);
  const management = config.t3?.management;
  if (!management) return;
  const path = workflowDatabasePath(config, true);
  const key = managementKey(configPath);
  const prior = inspectWorkflowUpgrade(path, key);
  if (prior.length) {
    const { verifyTerminalManagementRun } = await import('./workflow-receipts.js');
    for (const { run, workflow } of prior) await verifyTerminalManagementRun(run, workflow);
  }
  migrateWorkflowDatabase(path, key, prior);
}
