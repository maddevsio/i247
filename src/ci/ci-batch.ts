import { abbreviateCommitSha } from '../model/git-identity.js';
import { retryDisplacedRuns } from './ci-priority-retry.js';
import { mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import * as ci from './ci.js';
import { ciResult } from './ci-evidence.js';
import { batchPrs, candidateTitle } from './ci-identity.js';
import { admitThrottleCi } from '../throttle/throttle-ci.js';
import * as writers from '../publication/issue-writer.js';
import { resolve, join } from 'node:path';
import { waitForCi } from './ci-wait.js';
import { admitCiDispatch, cancelPriorityRuns } from './ci-priority.js';
import * as native from '../github/github-process.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { BatchCandidate, BatchContext } from '../delivery/delivery-batch-candidate.js';

/** Native exact-commit CI tests the complete merge chain on an immutable candidate branch. */
export async function batchCi(context: BatchContext, batch: BatchCandidate, whileQueued?: (snapshot: ReturnType<typeof ci.ciSnapshot>) => Promise<void>, onRun?: (run: NonNullable<ReturnType<typeof ci.ciSnapshot>['run']>) => void, beforeDispatch?: () => void) {
  const { config, projectId, project } = context;
  const request = { project: projectId, sha: batch.merge, mode: 'head' };
  const observed = ci.ciSnapshot(config, request);
  const initial = observed.status === 'no-run' ? dispatchBatchCi(context, batch, request, observed, beforeDispatch) : observed;
  let foundRun = false;
  const result = await waitForCi(config, request, message => process.stderr.write(message), {
    initial, discover: true, whileQueued, onStarted: beforeDispatch ? undefined : () => retryDisplacedRuns(config, batch.merge),
    onRun: run => {
      foundRun = true;
      if (observed.status === 'no-run') onRun?.(run);
    },
    intervalMs: project.delivery.queue.ciPollIntervalMs, timeoutMs: project.delivery.queue.ciWaitTimeoutMs,
  });
  if (beforeDispatch && !foundRun && result.reason === 'wait_timeout') {
    const latest = ci.ciSnapshot(config, request);
    return latest.status === 'no-run' ? discoveryExpired(latest) : latest;
  }
  return result;
}

function discoveryExpired(evidence: ReturnType<typeof ci.ciSnapshot>) {
  // Keep the dispatch marker: a late run may still appear, but only serial evidence can authorize delivery now.
  return ciResult(evidence, 'failure', 'batch_dispatch_discovery_timeout');
}

function dispatchBatchCi(context: BatchContext, batch: BatchCandidate, request: Parameters<typeof ci.ciSnapshot>[1],
  initial: ReturnType<typeof ci.ciSnapshot>, beforeDispatch?: () => void) {
  const { config, projectId, project } = context;
  if (!initial.workflow || !initial.repository) throw new VerbRefusal('Batch CI workflow is unavailable');
  const fields = { expected_sha: batch.merge, ...candidateTitle(batch.merge, batch.ref), ...batchPrs([...new Set(batch.members.map(member => member.pr))]),
    base_short_sha: abbreviateCommitSha(batch.base), runner_lane: 'candidate' };
  for (const member of batch.members) {
    admitCiDispatch(config, projectId, member.pr, 'candidate');
    admitThrottleCi(config, projectId, member.pr, member.head, initial);
  }
  const pr = batch.members[0].pr;
  return writers.withIssueWriter(initial.repository, pr, () => {
    const directory = resolve(project.root, project.delivery.queue.stateDirectory);
    mkdirSync(directory, { recursive: true });
    const marker = join(directory, `${batch.merge}.batch-dispatch`);
    beforeDispatch?.();
    try { writeFileSync(marker, JSON.stringify(batch), { flag: 'wx', mode: 0o600, flush: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      return beforeDispatch && Date.now() - statSync(marker).mtimeMs >= project.delivery.queue.ciWaitTimeoutMs
        ? discoveryExpired(initial) : initial;
    }
    if (admitCiDispatch(config, projectId, pr, 'candidate') && !beforeDispatch) cancelPriorityRuns(config, pr, batch.merge, 'candidate');
    try {
      native.githubExec('gh', ['workflow', 'run', initial.workflow!, '--repo', initial.repository!, '--ref', batch.ref,
        ...Object.entries(fields).flatMap(([key, value]) => ['--field', `${key}=${value}`])],
      { encoding: 'utf8', timeout: project.delivery.queue.gitTimeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      // An explicit rejection can release the intent. Transport failures could have created a run.
      const rejected = error instanceof native.GithubRateLimit || (error instanceof Error && 'stderr' in error
        && /\bHTTP (?:400|401|403|404|422|429)\b/.test(String(error.stderr)));
      if (!rejected) throw error;
      unlinkSync(marker);
      const observed = ci.ciSnapshot(config, request);
      return observed.status === 'no-run' ? ciResult(observed, 'failure', 'batch_dispatch_rejected') : observed;
    }
    return initial;
  });
}
