import { retainedMergeCi } from './ci-retained-merge.js';
import { ciEvidence, ciResult, requestSchema, selectedReadiness, type CiConfig, type CiJob, type CiRequest } from './ci-evidence.js';
import { inspectRun, testedCandidateSha, type RunObservation } from './ci-run-observation.js';
import { discoverRun } from './ci-run-selection.js';
import { observeMergeResult } from './ci-merge-result.js';
import { recoveryNext } from './ci-recovery-guidance.js';
import { cancelledRecovery, headFreshness } from './ci-recovery.js';
import { configCommandFlag } from '../config/config-source.js';
import { CiApiError } from './ci-api.js';
import { GithubRateLimit, GithubTransient, rethrowGithubRateLimit } from '../github/github-process.js';
import { ZodError } from 'zod';

/** One explicit authenticated observation; no watcher, cache, polling or production writes. */
export function ciSnapshot(config: CiConfig, request: CiRequest, completedJobs = new Map<string, CiJob[]>()): ReturnType<typeof ciResult> {
  const input = candidateInput(config, request);
  const { source, required, evidence } = ciEvidence(config, request, input);
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  if (!source) return finish('unavailable', 'unconfigured');
  const root = `repos/${source.repository}`;
  try {
    if (request.allowPreviousBase && input.mode === 'merge-result') {
      return headMergeSnapshot(config, request, { source, root, input, evidence, required, completedJobs });
    }
    const testedSha = candidateRevision(root, input, evidence);
    if (testedSha === null) return finish('stale', staleRevisionReason(root, input, evidence));
    evidence.tested_sha = testedSha;
    const observation = { source, root, input, testedSha, evidence, required, completedJobs };
    const result = input.run ? inspectRun(observation, input.run) : discoverRun(observation);
    if (!['no-run', 'pending', 'failure', 'cancelled'].includes(result.status) || !input.pr) return result;
    const freshness = evidence.strategy === 'head-contains-base' ? headFreshness(root, input, evidence) : null;
    if (freshness) return finish('stale', freshness);
    return result.status === 'cancelled' ? cancelledRecovery(root, result) : result;
  } catch (error) {
    rethrowGithubRateLimit(error);
    const reason = ciObservationFailure(error);
    return finish('unavailable', reason ?? 'github_or_payload_unavailable');
  }
}

export function ciObservationFailure(error: unknown) {
  if (error instanceof GithubRateLimit) return 'github_rate_limited';
  if (error instanceof GithubTransient || error instanceof CiApiError) return 'github_read_failed';
  if (error instanceof ZodError || error instanceof SyntaxError) return 'invalid_github_payload';
  if (error instanceof Error && 'status' in error) return 'github_read_failed';
  return null;
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Guidance only: callers/operators explicitly execute a command after checking this observation. */
export function ciNext(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr = '', configPath?: string | null) {
  const selector = configCommandFlag(configPath);
  const base = { reason: evidence.reason, sha: evidence.candidate_sha, ref, run: evidence.run?.html_url ?? null,
    ref_url: ref ? `https://github.com/${evidence.repository}/tree/${encodeURIComponent(ref)}` : null };
  if (evidence.status === 'success') return { ...base, state: 'verified-green', command: null, inspect: null, next: 'Reuse existing current-SHA green; no CI request needed' };
  const recovery = recoveryNext(evidence);
  if (recovery) return { ...base, ...recovery };
  if (evidence.status === 'pending') return { ...base, state: 'wait', command: null, inspect: null, next: pendingNext(evidence, ref, pr, selector) };
  const dispatch = dispatchSuggestion(evidence, ref, pr, selector);
  if (evidence.reason === 'merge_result_base_stale') return { ...base, state: 'stale-merge-base', command: null, inspect: null, next: 'no action: deliver refreshes base CI' };
  if (evidence.status === 'failure' || evidence.status === 'cancelled') return { ...base, ...retryNext(evidence, dispatch) };
  if ((evidence.status === 'no-run' || evidence.status === 'stale') && ref) return { ...base, state: 'needs-ci', inspect: null,
    command: dispatch,
    next: missingNext(evidence, pr) };
  return { ...base, ...unresolvedNext(evidence, ref, pr, selector, evidence.reason === 'wait_timeout') };
}

function pendingNext(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr: string, selector: string) {
  return evidence.jobs.length === 0
    ? `Run ${evidence.run?.id ?? 'unknown'} has zero jobs; this alone does not prove a failed or successful dispatch. Do not re-dispatch. Observe it again later with ${observeCommand(evidence, ref, pr, selector)}`
    : 'End your turn while waiting for this existing run; events wake you; do not dispatch a duplicate';
}

function unresolvedNext(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr: string, selector: string, timedOut: boolean) {
  const run = evidence.run;
  const prefix = timedOut ? `Discovery timeout with ${run ? `run ${run.id}` : 'no observed run'} is unresolved` : `Unresolved CI observation for ${run ? `run ${run.id}` : 'this candidate'}`;
  const rule = timedOut
    ? 'zero jobs or elapsed time alone does not prove a failed or successful dispatch. Keep the original dispatch receipt and identity; do not re-dispatch from this signal.'
    : 'do not infer missing CI or submit a duplicate.';
  return { state: timedOut ? 'unresolved' : 'unavailable', command: null,
    inspect: run ? `gh run view ${run.id} --repo ${quote(evidence.repository!)}` : null,
    next: `${prefix}: ${rule} Observe again with ${observeCommand(evidence, ref, pr, selector)}${timedOut ? ' and act only on a terminal conclusion or a new explicit failure' : ''}` };
}

function observeCommand(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr: string, selector: string) {
  return `i247 ci-status${selector} --sha ${quote(evidence.candidate_sha)} --pr ${quote(pr || '<pr>')} --ref ${quote(ref || '<ref>')}`;
}

function dispatchSuggestion(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr: string, selector: string) {
  return  pr && ref ? `i247 ci-dispatch${selector} --pr ${quote(pr)} --sha ${quote(evidence.candidate_sha)} --ref ${quote(ref)}` : null;
}

function candidateInput(config: CiConfig, request: CiRequest) {
  const strategy = selectedReadiness(config, request)?.delivery?.freshness ?? 'merge-result';
  return requestSchema.parse({ ...request, mode: request.mode ?? (request.pr && strategy === 'merge-result' ? 'merge-result' : 'head') });
}
function candidateRevision(root: string, input: ReturnType<typeof requestSchema.parse>, evidence: ReturnType<typeof ciEvidence>['evidence']) {
  if (input.mode !== 'merge-result') return testedCandidateSha(root, input);
  const candidate = observeMergeResult(root, input);
  evidence.base_sha = candidate?.base ?? null;
  evidence.base_ref = candidate?.ref;
  return candidate?.merge ?? null;
}

function retryNext(evidence: ReturnType<typeof ciSnapshot>, command: string | null) {
  return { state: evidence.status === 'cancelled' ? 'cancelled' : 'manual-retry', command,
    inspect: `gh run view ${evidence.run!.id} --repo ${quote(evidence.repository!)} --log-failed`,
    next: evidence.status === 'cancelled' ? 'Cancellation cause unknown (manual, hung or concurrency); inspect the run before an explicit retry. Cancellation is not source failure' : `Use the failure brief, fix the failed check and run make ${evidence.local_check ?? 'check'} locally, then explicitly retry this current-SHA attempt if authorized` };
}

function missingNext(evidence: ReturnType<typeof ciSnapshot>, pr: string) {
  if (evidence.identity === 'merge-result') return 'CI operator: dispatch the current merge result; retain task-impl, review and acceptance';
  return pr ? `After make ${evidence.local_check ?? 'check'} locally, dispatch once per ci-status hint for the current ref with this expected SHA; never rerun an old SHA as proof` : 'Supply PR=N to ci-status before requesting CI';
}

function staleRevisionReason(root: string, input: ReturnType<typeof requestSchema.parse>, evidence: ReturnType<typeof ciEvidence>['evidence']) {
  if (evidence.base_sha) return 'merge_result_base_stale';
  return input.mode === 'merge-result' ? headFreshness(root, input, evidence) ?? 'merge_result_unavailable' : 'pr_identity_changed';
}

function headMergeSnapshot(config: CiConfig, request: CiRequest, context: Omit<RunObservation, 'testedSha'>): ReturnType<typeof ciResult> {
  const retained = retainedMergeCi(context, request.merge);
  if (request.merge) return retained && retained.status !== 'no-run' ? retained : ciResult({ ...context.evidence, tested_sha: request.merge.merge, base_sha: request.merge.base }, 'no-run', 'no_matching_run');
  if (retained?.status === 'success' || retained?.status === 'no-run') return retained;
  const current = ciSnapshot(config, { ...request, allowPreviousBase: false }, context.completedJobs);
  if (current.status === 'success' || current.status === 'pending') return current;
  return retained ?? current;
}
