import { authorize } from '../config/authorization.js';
import { throttleCapacity } from '../throttle/throttle-runtime.js';
import { loadConfig } from '../config/config-file.js';
import * as cliOutput from './render-cli.js';
import * as occupancy from '../ci/ci-occupancy.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { consumeCapacityReset } from '../capacity/capacity-reset.js';
import { runVerification } from '../quality/verification.js';

import type { CliContext } from './cli-input.js';

export function showCliCapacity(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.role || !values.session || positionals.length !== 1) throw new VerbRefusal('capacity requires config, role and session; no extra arguments');
  const config = loadConfig(values.config);
  authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
  return throttleCapacity(config, values.project).then(snapshot => { const result = { ...snapshot, ci_occupancy: occupancy.ciOccupancyReport(config, values.project) }; output(result, () => cliOutput.renderCapacity(result)); });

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
  requireReleasedWriter(config.projects[values.project]?.githubReadiness?.testFixture === true, values.config, values.project);
  return consumeCapacityReset(config, { role: values.role, sessionId: values.session }, values.project, values.provider, values.retry === true)
    .then(result => { output(result, () => result.report + '\n'); });
}
