import { abbreviateCommitSha } from '../model/git-identity.js';
import { retryDisplacedRuns } from './priority-retry.js';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as mergeArtifacts from '../publication/github-merge-result.js';
import { commandPhase, progressQuiet } from '../platform/command-progress.js';
import { repositoryStorageKey } from '../github/repository-alias.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { admitThrottleCi } from '../throttle/ci.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { FactoryConfig } from '../config/config.js';
import * as ci from './ci.js';
import { dispatchContractGuidance, workflowDispatchRef } from './dispatch-contract.js';
import { candidateTitle } from './ci-identity.js';
import { waitForCi } from './wait.js';
import { githubExec, rethrowGithubRateLimit } from '../github/process.js';

import { admitCiDispatch, cancelPriorityRuns } from './priority.js';

/** One durable intent per exact CI candidate; uncertain external execution is observed, never repeated. */
export function dispatchCi(config: FactoryConfig, projectId: string, pr: number, sha: string, ref: string, initial = ci.ciSnapshot(config, { project: projectId, sha, pr: String(pr) }), lane: 'ordinary' | 'candidate' = 'ordinary', onSent?: () => void, verifyCandidate?: (snapshot: ReturnType<typeof ci.ciSnapshot>) => void, beforeWrite?: () => void) {
  if (initial.reason === 'merge_result_base_stale' && ref) {
    initial = refreshDispatchMerge(config, projectId, pr, sha, initial, lane, verifyCandidate, beforeWrite);
  }
  if (['pr_conflicts', 'pr_identity_changed'].includes(initial.reason)) throw new VerbRefusal(`CI dispatch refused: ${initial.reason}; ${initial.reason === 'pr_conflicts' ? 'resolve the actual PR conflicts; push and dispatch the new head' : 'observe the live PR head and newer run'}`);
  const project = config;
  const settings = project.delivery.queue;
  promoteQueuedCi(config, projectId, pr, sha, initial, lane, beforeWrite);
  const retry = initial.status === 'cancelled' || initial.status === 'failure';
  if ((initial.status === 'no-run' || retry) && ref) {
    commandPhase('workflow contract');
    const guidance = dispatchContractGuidance(initial, ref, lane === 'candidate');
    if (guidance) throw new VerbRefusal(guidance.next);
    commandPhase('precedence');
    const precedence = admitCiDispatch(config, projectId, pr, lane);
    commandPhase('dispatch admission');
    admitThrottleCi(config, projectId, pr, sha, initial);
    const binding = { repository: repositoryStorageKey(initial.repository!), workflow: initial.workflow!, sha, ref, pr, ...(lane === 'candidate' ? { lane } : {}), ...(initial.identity === 'merge-result' ? { merge: initial.tested_sha, base: initial.base_sha } : exactHeadDispatchBinding(initial, ref)), ...(retry ? { previousRun: initial.run!.id, previousAttempt: initial.run!.run_attempt } : {}) };
    return withIssueWriter(binding.repository, pr, () => {
      verifyCandidate?.(initial);
      const directory = resolve(project.root, settings.stateDirectory);
      mkdirSync(directory, { recursive: true });
      const path = join(directory, createHash('sha256').update(JSON.stringify(binding)).digest('hex') + '.dispatch');
      let dispatch = true;
      try { writeFileSync(path, JSON.stringify({ ...binding, phase: 'cancellation-pending' }), { flag: 'wx', mode: 0o600, flush: true }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const { phase, ...retained } = JSON.parse(readFileSync(path, 'utf8')) as typeof binding & { phase?: string };
        if (JSON.stringify({ ...retained, repository: repositoryStorageKey(String(retained.repository)) }) !== JSON.stringify(binding) || phase !== undefined && !['cancellation-pending', 'workflow-request-uncertain'].includes(phase)) throw new VerbRefusal('CI dispatch intent invalid; reconcile before retrying');
        // Legacy intents cannot establish whether the workflow request already happened.
        dispatch = phase === 'cancellation-pending';
      }
      if (dispatch) {
        if (precedence) {
          commandPhase('precedence cancellation');
          cancelPriorityRuns(config, pr, sha, lane, beforeWrite);
        }
        const fields = { ...(lane === 'candidate' ? { runner_lane: lane } : {}), expected_sha: sha, ...candidateTitle(sha, ref, String(pr)), ...(initial.identity === 'merge-result' ? { expected_merge: initial.tested_sha!, expected_base: initial.base_sha!, merge_short_sha: abbreviateCommitSha(initial.tested_sha!), base_short_sha: abbreviateCommitSha(initial.base_sha!) } : {}) };
        const pending = path + '.request';
        writeFileSync(pending, JSON.stringify({ ...binding, phase: 'workflow-request-uncertain' }), { mode: 0o600, flush: true });
        commandPhase('workflow request');
        beforeWrite?.();
        renameSync(pending, path);
        requestWorkflow(initial, ref, fields, settings.gitTimeoutMs);
        onSent?.();
      }
      if (!dispatch && !progressQuiet()) process.stderr.write('CI dispatch not re-sent: retained uncertain request; observing only. Inspect native workflow runs before recovery.\n');
      return initial;
    });
  }
  return initial;
}

function exactHeadDispatchBinding(initial: ReturnType<typeof ci.ciSnapshot>, ref: string) {
  // Older head observations with a different base could retain an intent for a request sent to that base.
  return initial.base_ref && initial.base_ref !== ref ? { dispatchRef: ref } : {};
}

function refreshDispatchMerge(config: FactoryConfig, projectId: string, pr: number, sha: string,
  initial: ReturnType<typeof ci.ciSnapshot>, lane: 'ordinary' | 'candidate',
  verifyCandidate?: (snapshot: ReturnType<typeof ci.ciSnapshot>) => void, beforeWrite?: () => void) {
  commandPhase('precedence');
  admitCiDispatch(config, projectId, pr, lane);
  commandPhase('merge preparation');
  admitThrottleCi(config, projectId, pr, sha, initial);
  const pair = { pr, head: sha, base: initial.base_sha! };
  withIssueWriter(initial.repository!, pr, () => {
    verifyCandidate?.(initial);
    mergeArtifacts.publishGithubMerge(config, pair, beforeWrite);
    mergeArtifacts.cleanupGithubMerges(initial.repository!, pair, undefined, beforeWrite, config.root);
  });
  return ci.ciSnapshot(config, { project: projectId, sha, pr: String(pr) });
}

function requestWorkflow(initial: ReturnType<typeof ci.ciSnapshot>, ref: string, fields: Record<string, string>, timeout: number) {
  try {
    githubExec('gh', ['workflow', 'run', initial.workflow!, '--repo', initial.repository!, '--ref', workflowDispatchRef(initial, ref),
      ...Object.entries(fields).flatMap(([key, value]) => ['--field', `${key}=${value}`])],
    { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    rethrowGithubRateLimit(error);
    const failure = error as { stderr?: string; message: string };
    throw new VerbRefusal(`CI dispatch failed: ${failure.stderr || failure.message}; outcome uncertain; retry observes only and does not re-send`);
  }
}

/** Queue polling remains read-only after the shared recoverable dispatch. */
export async function queueCi(config: FactoryConfig, projectId: string, pr: number, sha: string, ref: string, onRun?: (run: NonNullable<ReturnType<typeof ci.ciSnapshot>['run']>) => void, admit?: (alreadyGreen: boolean) => void) {
  const observed = ci.ciSnapshot(config, { project: projectId, sha, pr: String(pr) });
  admit?.(observed.status === 'success');
  if (observed.status === 'failure') return observed;
  const initial = dispatchCi(config, projectId, pr, sha, ref, observed, 'candidate');
  if (!ref && ['no-run', 'cancelled', 'failure'].includes(initial.status)) return initial;
  const settings = config.delivery.queue;
  return waitForCi(config, { project: projectId, sha, pr: String(pr) }, message => { if (!progressQuiet()) process.stderr.write(message); }, {
    discover: true, initial, onRun: ['no-run', 'cancelled', 'failure'].includes(observed.status) ? onRun : undefined,
    onStarted: () => retryDisplacedRuns(config, sha), ignoreRun: ['cancelled', 'failure'].includes(initial.status) ? initial.run!.id : undefined, intervalMs: settings.ciPollIntervalMs, timeoutMs: settings.ciWaitTimeoutMs,
  });
}

function promoteQueuedCi(config: FactoryConfig, projectId: string, pr: number, sha: string, initial: ReturnType<typeof ci.ciSnapshot>, lane: 'ordinary' | 'candidate', beforeWrite?: () => void) {
  if (lane === 'candidate' && initial.status === 'pending' && initial.run?.status === 'queued' && admitCiDispatch(config, projectId, pr, lane)) {
    withIssueWriter(initial.repository!, pr, () => cancelPriorityRuns(config, pr, sha, lane, beforeWrite));
  }
}
