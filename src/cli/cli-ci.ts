import { quote } from '../onboarding/process.js';
import { resolve } from 'node:path';
import { assertProject } from '../config/project-identity.js';
import { retryDisplacedRuns } from '../ci/ci-priority-retry.js';
import { dispatchContractGuidance } from '../ci/ci-dispatch-contract.js';
import { ciOccupancyReport } from '../ci/ci-occupancy.js';
import { progressQuiet } from '../platform/command-progress.js';
import { requireCliOptions, type CliContext } from './cli-input.js';
import * as ciBrief from '../ci/ci-brief.js';
import * as ciWait from '../ci/ci-wait.js';
import * as ci from '../ci/ci.js';
import { loadConfig } from '../config/config-file.js';
import * as cliOutput from './render-cli.js';
import { dispatchCi } from '../ci/queue-ci.js';
import { VerbRefusal } from '../model/verb-refusal.js';


export function dispatchCliCi(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project', 'pr', 'sha', 'ref'], ['config', 'project', 'pr', 'sha', 'ref', 'lane', 'format'], 'ci-dispatch requires config, project, PR, SHA, REF and optional lane only');
  const { output } = context;
  const config = loadConfig(values.config);
  assertProject(config, values.project!);
  const initial = dispatchCi(config, values.project, Number(values.pr), values.sha, values.ref, undefined, values.lane as 'ordinary' | 'candidate' | undefined);
  const previousRun = initial.status === 'failure' || initial.status === 'cancelled' ? initial.run?.id : undefined;
  const finish = (result: ReturnType<typeof ci.ciSnapshot>) => output(result, () => `CI request observed: ${result.status}; next: i247 ci-status --config ${quote(resolve(values.config))} --pr ${values.pr} --sha ${values.sha} --ref ${values.ref} --mode ${result.identity}${result.identity === 'merge-result' && result.tested_sha && result.base_sha ? ` --expected-merge ${result.tested_sha} --expected-base ${result.base_sha}` : ''}${previousRun ? ` --after-run ${previousRun}` : ''} --wait\n`);
  if (values.lane === 'candidate') return ciWait.waitForCi(config, { project: values.project, pr: values.pr, sha: values.sha }, message => { if (!progressQuiet()) process.stderr.write(message); }, {
    initial, ignoreRun: previousRun, discover: true, untilStarted: true, onStarted: () => retryDisplacedRuns(config, values.sha),
  }).then(finish);
  finish(initial);
  return;

}

export function showCliCi(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.project || positionals.length !== 1) throw new VerbRefusal('ci-status requires config and project; no extra arguments');
  const config = loadConfig(values.config);
  const merge = values['expected-merge'], base = values['expected-base'];
  if (Boolean(merge) !== Boolean(base) || merge && (!/^[a-f0-9]{40}$/.test(merge) || !/^[a-f0-9]{40}$/.test(base!) || values.mode !== 'merge-result' || !values.pr)) throw new VerbRefusal('Expected merge and base require full SHAs, PR and merge-result mode');
  const ignoreRun = previousRunToSkip(values);
  const request = { allowPreviousBase: Boolean(values.run || merge), sha: values.sha, run: values.run, mode: values.mode, pr: values.pr, project: values.project, ...(merge ? { merge: { merge, base: base! } } : {}) };
  const finish = (snapshot: ReturnType<typeof ci.ciSnapshot>) => {
    const next = ci.ciNext(snapshot, values.ref ?? '', snapshot.pr, resolve(values.config!));
    const contract = snapshot.status === 'no-run' ? dispatchContractGuidance(snapshot, values.ref ?? '') : null;
    if (contract) Object.assign(next, contract, { state: 'bootstrap-required' });
    const result = { brief: ciBrief.ciActionableBrief(snapshot, next), ...snapshot, next, ci_occupancy: ciOccupancyReport(config, values.project) };
    output(result, () => cliOutput.renderCi(result));
  };
  if (values.wait) return ciWait.waitForCi(config, request, message => { if (!progressQuiet()) process.stderr.write(message); }, { discover: Boolean(values.mode && !values.run), ignoreRun }).then(snapshot => {
    finish(snapshot);
    if (snapshot.status !== 'success') process.exitCode = 2;
  });
  finish(ci.ciSnapshot(config, request));
  return;

}

function previousRunToSkip(values: CliContext['values']) {
  const afterRun = values['after-run'];
  if (afterRun && (!values.wait || !values.mode || values.run || !/^[1-9]\d*$/.test(afterRun) || !Number.isSafeInteger(Number(afterRun)))) throw new VerbRefusal('after-run requires a positive run ID, --mode and --wait, without --run');
  return afterRun ? Number(afterRun) : undefined;
}
