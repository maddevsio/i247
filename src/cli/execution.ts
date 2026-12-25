import { authorize } from '../config/authorization.js';
import { quotaSelectors, validateCapacityOptions } from '../capacity/source-selection.js';
import { capacitySnapshot } from '../capacity/capacity.js';
import { accountThresholds, throttleCapacity } from '../throttle/runtime.js';
import { loadConfig } from '../config/file.js';
import * as cliOutput from './render-cli.js';
import * as occupancy from '../ci/occupancy.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { consumeCapacityReset } from '../capacity/reset.js';
import { runVerification } from '../quality/verification.js';

import type { CliContext } from './input.js';

export function showCliCapacity(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.role || !values.session || positionals.length !== 1) throw new VerbRefusal('capacity requires config, role and session; no extra arguments');
  const config = loadConfig(values.config);
  authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
  const instanceId = values['instance-id'];
  const options = { ade: quotaSelectors.ade.parse(values.ade), native: values.native, refresh: values.refresh, instanceId };
  validateCapacityOptions(options);
  const observation = Object.values(options).some(Boolean) ? capacitySnapshot(config, values.project, options) : throttleCapacity(config, values.project);
  return observation.then(snapshot => { const result = { ...snapshot, ci_occupancy: occupancy.ciOccupancyReport(config, values.project) }; output(result, () => cliOutput.renderCapacity({ ...result, accountThresholds: accountThresholds(config, snapshot) })); });

}

export function verifyCliRevision(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.role || !values.session || !values.project || !values.revision || !values.check || !values.checkout || positionals.length !== 1) throw new VerbRefusal('verify requires config, role, session, project, revision, check and checkout');
  const result = runVerification(loadConfig(values.config), { role: values.role, sessionId: values.session }, { projectId: values.project, revision: values.revision, check: values.check, checkout: values.checkout });
  output(result, () => cliOutput.renderVerification(result));
  if (!result.passed) throw new Error('Verification failed');
  return;

}

export function resetCliCapacity(context: CliContext) {
  const { values, output } = context;
  if (!values.config || !values.project || !values.provider || !values.role || !values.session) throw new VerbRefusal('capacity-reset requires config, project, provider, role and session');
  const config = loadConfig(values.config);
  requireReleasedWriter(config?.githubReadiness?.testFixture === true, values.config);
  return consumeCapacityReset(config, { role: values.role, sessionId: values.session }, values.provider, values.retry === true)
    .then(result => { output(result, () => result.report + '\n'); });
}
