import type { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';
import { writeWorkflowPolicy } from '../config/state/workflow-policy.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { managementIntervals } from './management-intervals.js';
import { readManagement, recordManagementRun, updateManagement } from './management-state.js';
import { moveSuspendedCandidates, requireSavedQueueCandidates } from './saved-queue-candidate.js';
import { verifyTerminalManagementRun } from './workflow-receipts.js';
import { reserveRuntimePin, type WorkflowRuntimePin } from './workflow-runtime-pin.js';

type Receipt = { runId: string; workflow: string; status: string };

function recordedLaunch(database: DatabaseSync, key: string) {
  const row = database.prepare('SELECT run, workflow, launch_key FROM management_run WHERE key = ?').get(key);
  return row ? { run: String(row.run), workflow: String(row.workflow), launchKey: String(row.launch_key ?? key) } : null;
}

function stopRow(database: DatabaseSync) {
  return database.prepare('SELECT restart_key FROM management_stop WHERE id = 1').get();
}

export async function launchManagement(config: FactoryConfig, path: string, key: string, start: (launchKey: string) => Receipt, pin?: WorkflowRuntimePin): Promise<Receipt> {
  const snapshot = readManagement(config, path, database => ({
    prior: recordedLaunch(database, key),
    stopped: Boolean(stopRow(database)),
  }));
  if (!snapshot?.stopped) return recordManagementRun(config, key, () => start(snapshot?.prior?.launchKey ?? key), pin);
  const { prior } = snapshot;
  if (prior) await verifyTerminalManagementRun(prior.run, prior.workflow);
  const launchKey = await reserveRestart(config, key, prior?.run, pin);
  const receipt = start(launchKey);
  await confirmRestart(config, key, launchKey, prior?.run, receipt);
  return receipt;
}

function reserveRestart(config: FactoryConfig, key: string, prior: string | undefined, pin?: WorkflowRuntimePin) {
  return updateManagement(config, key, database => {
    const stop = stopRow(database);
    if (!stop || recordedLaunch(database, key)?.run !== prior) throw new VerbRefusal('The management run changed during restart. Retry start.');
    if (prior) requireSavedQueueCandidates(database, prior);
    const launchKey = prior ? `${key}-after-${prior}` : key;
    reserveRuntimePin(database, launchKey, pin);
    if (config.workflow?.management || managementIntervals(config)) writeWorkflowPolicy(database, config, true);
    database.prepare('UPDATE management_stop SET restart_key = ? WHERE id = 1').run(launchKey);
    return launchKey;
  });
}

function confirmRestart(config: FactoryConfig, key: string, launchKey: string, prior: string | undefined, receipt: Receipt) {
  return updateManagement(config, key, database => {
    if (receipt.runId === prior || !['running', 'waiting'].includes(receipt.status)) {
      throw new VerbRefusal(`T3 did not start an active replacement workflow (${receipt.runId}: ${receipt.status}). STOP remains active.`);
    }
    const current = recordedLaunch(database, key);
    if (current?.run === receipt.runId && current.launchKey === launchKey && !stopRow(database)) return;
    if (current?.run !== prior || stopRow(database)?.restart_key !== launchKey) {
      throw new VerbRefusal('The management restart reservation changed. STOP remains active.');
    }
    database.prepare(`
      INSERT INTO management_run (key, run, workflow, exact_ci, launch_key) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET run = excluded.run, workflow = excluded.workflow, exact_ci = 1, launch_key = excluded.launch_key
    `).run(key, receipt.runId, receipt.workflow, launchKey);
    if (prior) moveSuspendedCandidates(database, prior, receipt.runId);
    if (prior && config.workflow?.management) {
      database.prepare(`INSERT INTO management_fact (run, audience, id, observation)
        SELECT ?, ?, id, observation FROM management_fact
        WHERE run = ? AND acknowledged = 0 AND id GLOB 'task-*-outcome'
          AND json_extract(observation, '$.source') = 'management-report'`)
        .run(receipt.runId, config.workflow.management.escalations.taskBlocked, prior);
    }
    database.prepare('DELETE FROM workflow_runtime_pin WHERE operation = ? AND operation <> ?').run(key, launchKey);
    database.prepare('UPDATE workflow_runtime_pin SET operation = ? WHERE operation = ?').run(key, launchKey);
    database.prepare('DELETE FROM management_stop WHERE id = 1').run();
  });
}
