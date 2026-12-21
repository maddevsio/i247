import { quote } from '../onboarding/process.js';
import { resolve } from 'node:path';
import { z } from 'zod';
import { ciApi } from '../ci/api.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { assertProject } from '../config/project-identity.js';
import { retryDisplacedRuns } from '../ci/priority-retry.js';
import { bootstrapWorkflowGuidance } from '../ci/bootstrap-workflow.js';
import { dispatchContractGuidance } from '../ci/dispatch-contract.js';
import { ciOccupancyReport } from '../ci/occupancy.js';
import { commandPhase, progressQuiet } from '../platform/command-progress.js';
import { requireCliOptions, type CliContext } from './input.js';
import * as ciBrief from '../ci/brief.js';
import * as ciWait from '../ci/wait.js';
import * as ci from '../ci/ci.js';
import { loadConfig } from '../config/file.js';
import * as cliOutput from './render-cli.js';
import { dispatchCi } from '../ci/queue-ci.js';
import { VerbRefusal } from '../model/verb-refusal.js';


export function dispatchCliCi(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project', 'pr', 'sha', 'ref'], ['config', 'project', 'pr', 'sha', 'ref', 'lane', 'format'], 'ci-dispatch requires config, project, PR, SHA, REF and optional lane only');
  const { output } = context;
  const config = loadConfig(values.config);
  assertProject(config, values.project!);
  let sent = false;
  const initial = dispatchCi(config, values.project, Number(values.pr), values.sha, values.ref, undefined,
    values.lane as 'ordinary' | 'candidate' | undefined, () => { sent = true; });
  const previousRun = initial.status === 'failure' || initial.status === 'cancelled' ? initial.run?.id : undefined;
  const finish = (result: ReturnType<typeof ci.ciSnapshot>) => output({ ...result, dispatch_sent: sent }, () => {
    const observation = sent
      ? `CI dispatch sent; ${result.run && result.run.id !== previousRun ? `run observed: ${result.status}` : 'run discovery pending'}`
      : `CI request observed: ${result.status}`;
    const merge = result.identity === 'merge-result' && result.tested_sha && result.base_sha ? ` --expected-merge ${result.tested_sha} --expected-base ${result.base_sha}` : '';
    return `${observation}; next: i247 ci-status --config ${quote(resolve(values.config))} --pr ${values.pr} --sha ${values.sha} --ref ${quote(values.ref)} --mode ${result.identity}${merge}${previousRun ? ` --after-run ${previousRun}` : ''} --wait\n`;
  });
  if (values.lane === 'candidate') {
    commandPhase('run discovery');
    return ciWait.waitForCi(config, { project: values.project, pr: values.pr, sha: values.sha }, message => { if (!progressQuiet()) process.stderr.write(message); }, {
      initial, ignoreRun: previousRun, discover: true, untilStarted: true, onStarted: () => retryDisplacedRuns(config, values.sha),
    }).then(finish);
  }
  finish(initial);
  return;

}

export function showCliCi(context: CliContext) {
  const { values, positionals, output } = context;
  if (!values.config || !values.project || positionals.length !== 1) throw new VerbRefusal('ci-status requires config and project; no extra arguments');
  const config = loadConfig(values.config);
  const merge = expectedMerge(values);
  const ignoreRun = previousRunToSkip(values);
  const { sha, ref } = statusCandidate(values, config.githubReadiness?.ciSource?.repository);
  const request = { allowPreviousBase: Boolean(values.run || merge), sha, run: values.run, mode: values.mode, pr: values.pr, project: values.project, merge };
  const finish = (snapshot: ReturnType<typeof ci.ciSnapshot>) => {
    let contract: ReturnType<typeof dispatchContractGuidance> = null;
    if (snapshot.reason === 'bootstrap_workflow_absent') {
      contract = bootstrapWorkflowGuidance(snapshot);
    } else if (snapshot.status === 'no-run') {
      try {
        contract = dispatchContractGuidance(snapshot, ref, false, snapshot.base_ref ?? snapshot.pr_base_ref);
      } catch {
        snapshot = { ...snapshot, status: 'unavailable', reason: 'github_or_payload_unavailable' };
      }
    }
    const next = ci.ciNext(snapshot, ref, snapshot.pr, resolve(values.config!));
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

function expectedMerge(values: CliContext['values']) {
  const merge = values['expected-merge'], base = values['expected-base'];
  if (Boolean(merge) !== Boolean(base) || merge && (!/^[a-f0-9]{40}$/.test(merge) || !/^[a-f0-9]{40}$/.test(base!) || values.mode !== 'merge-result' || !values.pr)) throw new VerbRefusal('Expected merge and base require full SHAs, PR and merge-result mode');
  return merge ? { merge, base: base! } : undefined;
}

const pullHeadSchema = z.object({ head: z.object({ sha: commitShaSchema, ref: z.string().min(1) }) });

function statusCandidate(values: CliContext['values'], repository?: string) {
  if (!values.pr || (values.sha && values.ref)) return { sha: values.sha, ref: values.ref ?? '' };
  if (!repository) {
    if (!values.sha) throw new VerbRefusal('ci-status needs a configured CI source to resolve the PR head; supply --sha <full-sha> to observe an explicit candidate');
    return { sha: values.sha, ref: '' };
  }
  const pull = pullHeadSchema.safeParse(ciApi(`repos/${repository}/pulls/${values.pr}`));
  if (!pull.success) throw new VerbRefusal(`ci-status could not resolve a full head SHA and ref for PR #${values.pr}`);
  return { sha: values.sha ?? pull.data.head.sha, ref: values.ref ?? pull.data.head.ref };
}

function previousRunToSkip(values: CliContext['values']) {
  const afterRun = values['after-run'];
  if (afterRun && (!values.wait || !values.mode || values.run || !/^[1-9]\d*$/.test(afterRun) || !Number.isSafeInteger(Number(afterRun)))) throw new VerbRefusal('after-run requires a positive run ID, --mode and --wait, without --run');
  return afterRun ? Number(afterRun) : undefined;
}
