import { authorize } from './authorization.js';
import { throttleCapacity } from './throttle-runtime.js';
import { loadConfig } from './config-file.js';
import * as cliOutput from './output/cli.js';
import { VerbRefusal } from './verb-refusal.js';
import { runVerification } from './verification.js';

import type { CliContext } from './cli-input.js';

export function showCliCapacity(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.role || !values.session || values.db !== undefined || positionals.length !== 1) throw new VerbRefusal('capacity requires config, role and session; no database or extra arguments');
  const config = loadConfig(values.config);
  authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
  return throttleCapacity(config, values.project).then(snapshot => { output(snapshot, () => cliOutput.renderCapacity(snapshot)); });

}

export function verifyCliRevision(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.role || !values.session || !values.project || !values.revision || !values.check || !values.checkout || values.db !== undefined || positionals.length !== 1) throw new VerbRefusal('verify requires config, role, session, project, revision, check and checkout; no database');
  const result = runVerification(loadConfig(values.config), { role: values.role, sessionId: values.session }, { projectId: values.project, revision: values.revision, check: values.check, checkout: values.checkout });
  output(result, () => cliOutput.renderVerification(result));
  if (!result.passed) throw new Error('Verification failed');
  return;

}
