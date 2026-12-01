import { existsSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { runtimeCommand } from './harness-runtime.js';
import { loadConfig } from '../config/config-file.js';
import { inspectWorkflowUpgrade, migrateWorkflowDatabase, workflowDatabasePath } from '../config/state/workflow-migrations.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { managementKey } from './management-state.js';
import { installWorkflows } from './install-workflows.js';

const subprocessRefusal = z.object({ cause: z.string() });

export const workflowDecisionPolicyMarker = '.exact-ci-decisions';

/** The prepared release owns the schema it will use after activation. */
export function prepareRuntimeState(release: string, config: string, run: typeof runtimeCommand) {
  const entry = join('dist', 'runtime', basename(fileURLToPath(new URL('./prepare-runtime-state-main.js', import.meta.url))));
  if (!existsSync(join(release, entry))) return;
  try {
    run('node', [entry, resolve(config)], release, process.env);
  } catch (error) {
    const failure = `Workflow SQLite migration failed for ${resolve(config)}`;
    const observed = subprocessRefusal.safeParse(error);
    const refusal = observed.success ? observed.data.cause.trim() : '';
    throw new Error(refusal ? `${failure}: ${refusal}` : failure, { cause: error });
  }
}

export async function prepareWorkflowState(configPath: string, release?: string) {
  const config = loadConfig(configPath);
  const management = config.t3?.management;
  if (!management) return;
  const path = workflowDatabasePath(config, true);
  const key = managementKey(configPath);
  const prior = inspectWorkflowUpgrade(path, key, true);
  if (prior.length) {
    const { verifyTerminalManagementRun } = await import('./workflow-receipts.js');
    for (const { run, workflow } of prior) await verifyTerminalManagementRun(run, workflow);
  }
  if (release) {
    try { installWorkflows(release); }
    catch (error) { throw new VerbRefusal(`Could not install T3 workflows: ${String(error)}`); }
  }
  migrateWorkflowDatabase(path, key, prior, true);
  if (release) writeFileSync(join(release, workflowDecisionPolicyMarker), 'exact-ci\n');
}
