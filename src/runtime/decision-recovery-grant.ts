import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { exactDecisionRevision, migrateWorkflowDatabase, queueStorageRevision, workflowDatabasePath, workflowRuntimePinRevision } from '../config/state/workflow-migrations.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireCurrentWorkflowWriter, requireVerifiedRelease } from '../task/writer-release.js';
import { runtimeRoot } from './harness-runtime.js';
import { assignmentRun, managementKey, readManagement, type WorkflowAssignment } from './management-state.js';
import { workflowTaskParent } from './management-queue-scope.js';
import { readT3Thread } from './t3-thread.js';
import { workflowDecisionPolicyMarker } from './prepare-runtime-state.js';
import { readDecisionRecovery } from './workflow-receipts.js';
import { readRuntimePin } from './workflow-runtime-pin.js';

const transcript = z.object({ messages: z.array(z.object({ role: z.string(), text: z.string() })) });
const briefing = /^Read AGENTS\.md and use Node\.js to run the i247 launcher at ("(?:[^"\\]|\\.)*") with arguments briefing --role \S+ --issue (\d+) --config ("(?:[^"\\]|\\.)*") --section all\./;

function recordedRelease(root: string, configPath: string, issue: number, thread: string) {
  const { messages } = transcript.parse(readT3Thread('t3', thread));
  const paths = new Set(messages.flatMap(message => {
    const match = message.role === 'system' && briefing.exec(message.text);
    return match && Number(match[2]) === issue && JSON.parse(match[3]) === configPath ? [String(JSON.parse(match[1]))] : [];
  }));
  const launcher = paths.values().next().value;
  if (paths.size !== 1 || !launcher) throw new VerbRefusal('T3 did not record a unique original release in the decision briefing.');
  const source = dirname(dirname(launcher));
  if (dirname(source) !== realpathSync(root) || !/^release-[a-z0-9]+$/i.test(basename(source))
    || launcher !== join(source, 'bin/i247.mjs') || realpathSync(source) !== source || realpathSync(launcher) !== launcher) {
    throw new VerbRefusal('The decision briefing does not point to a retained release in this runtime.');
  }
  if (!existsSync(join(source, workflowDecisionPolicyMarker))) {
    throw new VerbRefusal('The retained release predates exact-CI decision receipts.');
  }
  return { source, sha: requireVerifiedRelease(source) };
}

/** A process-local grant for the host's exact paused receipt. No activation slot or generic guard is changed. */
export async function decisionRecoveryGrant(config: FactoryConfig, path: string, assignment: WorkflowAssignment) {
  const root = realpathSync(runtimeRoot());
  const key = managementKey(path);
  const { parent, issue } = workflowTaskParent(assignment.run);
  const verifyInstallation = () => {
    requireCurrentWorkflowWriter(config.githubReadiness!.testFixture, root);
    const admitted = readManagement(config, path, (database, revision) => {
      if (assignmentRun(database, key) !== parent) return false;
      if (issue !== null && (issue !== assignment.issue || revision < queueStorageRevision
        || !database.prepare('SELECT 1 FROM workflow_queue_task WHERE run = ? AND parent = ?').get(assignment.run, parent))) return false;
      const existing = database.prepare('SELECT 1 FROM workflow_assignment WHERE run = ? AND issue = ? AND requirements = ?')
        .get(assignment.run, assignment.issue, assignment.requirements);
      const pin = revision >= workflowRuntimePinRevision ? readRuntimePin(database, parent, 'i247-management') : undefined;
      return existing && (!pin || pin.source === null && pin.sha === null);
    }, exactDecisionRevision);
    if (!admitted) throw new VerbRefusal('Decision recovery requires the recorded legacy assignment without a runtime pin.');
  };
  verifyInstallation();
  const checkpoint = await readDecisionRecovery(assignment.run);
  const { source, sha } = recordedRelease(root, path, assignment.issue, checkpoint.thread.threadId);
  migrateWorkflowDatabase(workflowDatabasePath(config, true), key);
  return {
    checkpoint,
    verify: async () => {
      const current = await readDecisionRecovery(assignment.run);
      if (!isDeepStrictEqual(current, checkpoint)) throw new VerbRefusal('The paused T3 decision checkpoint changed during recovery.');
      if (realpathSync(source) !== source || requireVerifiedRelease(source) !== sha) throw new VerbRefusal('The verified legacy runtime revision changed during decision recovery.');
      verifyInstallation();
    },
  };
}
