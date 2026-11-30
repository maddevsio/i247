import { managementIntervals } from './management-intervals.js';
import { realpathSync } from 'node:fs';
import type { CliContext } from '../cli/cli-input.js';
import { loadConfig } from '../config/config-file.js';
import { readWorkflowPolicy, writeWorkflowPolicy } from '../config/state/workflow-policy.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { managementRoute } from '../task/workflow-task-admission.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { writeRoleFact } from './management-facts.js';
import { wakeConfiguredManagementRole } from './management-observation.js';
import { assignmentRun, managementKey, updateManagement } from './management-state.js';
import { verifyActiveManagementRun } from './workflow-receipts.js';

export async function reloadManagement({ values, output }: CliContext) {
  if (!values.config) throw new VerbRefusal('Select the running workflow installation with --config.');
  const path = realpathSync(values.config);
  const config = loadConfig(path);
  if (!managementIntervals(config)) throw new VerbRefusal('Reload requires a configured continuous T3 management workflow.');
  requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
  const route = await managementRoute(path);
  await verifyActiveManagementRun(route.run, config.t3!.management!.ref);
  const key = managementKey(path);
  const { revision, above, facts } = await updateManagement(config, key, database => {
    const run = assignmentRun(database, key);
    if (run !== route.run) throw new VerbRefusal('The admitted management run changed before reload.');
    if (!readWorkflowPolicy(database)) throw new VerbRefusal('Start management before reloading its active policy.');
    const accepted = writeWorkflowPolicy(database, config);
    const facts = accepted.revision === 1 ? [] : [route.supervisor.role, route.coordinator.role].map(audience => {
      const fact = { run, audience, id: `configuration:${accepted.revision}` };
      writeRoleFact(database, run, fact, () => ({ source: 'configuration', observedAt: new Date().toISOString(), revision: accepted.revision }));
      return fact;
    });
    return { ...accepted, facts };
  });
  const signals = await Promise.allSettled(facts.map(fact => wakeConfiguredManagementRole(path, fact)));
  if (signals.some(result => result.status === 'rejected')) {
    throw new VerbRefusal(`Policy revision ${revision} is active. A role signal failed. Repeat reload to send the retained facts.`);
  }
  output({ revision, above }, () => `workflow policy revision: ${revision}\nhost-load load5 above: ${above ?? 'unset'}\n`);
}
