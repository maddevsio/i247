import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { runtimeCommand } from './harness-runtime.js';
import { loadConfig } from '../config/config-file.js';
import { migrateWorkflowDatabase, workflowDatabasePath } from '../config/state/workflow-migrations.js';
import { managementKey } from './management-state.js';

/** The prepared release owns the schema it will use after activation. */
export function prepareRuntimeState(release: string, config: string, run: typeof runtimeCommand) {
  const entry = join('dist', 'runtime', basename(fileURLToPath(new URL('./prepare-runtime-state-main.js', import.meta.url))));
  if (!existsSync(join(release, entry))) return;
  try {
    run('node', [entry, resolve(config)], release, process.env);
  } catch (error) {
    throw new Error(`Workflow SQLite migration failed for ${resolve(config)}`, { cause: error });
  }
}

export function prepareWorkflowState(configPath: string) {
  const config = loadConfig(configPath);
  if (config.t3?.management) migrateWorkflowDatabase(workflowDatabasePath(config, true), managementKey(configPath));
}
