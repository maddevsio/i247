import { retainedMergeCi } from './ci-retained-merge.js';
import { ciEvidence, ciResult, requestSchema, selectedReadiness, type CiConfig, type CiJob, type CiRequest } from './ci-evidence.js';
import { inspectRun, testedCandidateSha, type RunObservation } from './ci-run-observation.js';
import { discoverRun } from './ci-run-selection.js';
import { observeMergeResult } from './ci-merge-result.js';
import { recoveryNext } from './ci-recovery-guidance.js';
import { cancelledRecovery, headFreshness } from './ci-recovery.js';
import { rethrowGithubRateLimit } from '../github/github-process.js';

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
    return finish('unavailable', 'github_or_payload_unavailable');
  }
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Guidance only: callers/operators explicitly execute a command after checking this observation. */
export function ciNext(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr = '') {
  const base = { reason: evidence.reason, sha: evidence.candidate_sha, ref, run: evidence.run?.html_url ?? null,
    ref_url: ref ? `https://github.com/${evidence.repository}/tree/${encodeURIComponent(ref)}` : null };
  if (evidence.status === 'success') return { ...base, state: 'verified-green', command: null, inspect: null, next: 'Reuse existing current-SHA green; no CI request needed' };
  const recovery = recoveryNext(evidence);
  if (recovery) return { ...base, ...recovery };
  if (evidence.status === 'pending') return { ...base, state: 'wait', command: null, inspect: null, next: 'End your turn while waiting for this existing run; events wake you; do not dispatch a duplicate' };
  const dispatch = dispatchSuggestion(evidence, ref, pr);
  if (evidence.reason === 'merge_result_base_stale') return { ...base, state: 'stale-merge-base', command: null, inspect: null, next: 'Retain head evidence for review and acceptance; guarded deliver obtains current-base CI for its candidate' };
  if (evidence.status === 'failure' || evidence.status === 'cancelled') return { ...base, ...retryNext(evidence, dispatch) };
  if ((evidence.status === 'no-run' || evidence.status === 'stale') && ref) return { ...base, state: 'needs-ci', inspect: null,
    command: dispatch,
    next: missingNext(evidence, pr) };
  return { ...base, state: 'unavailable', command: null, inspect: null, next: 'Reconcile unavailable CI observation; do not infer missing CI or submit a duplicate' };
}

function dispatchSuggestion(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr: string) {
  return  pr && ref ? `i247 ci-dispatch --project ${quote(evidence.project || '<project>')} --pr ${quote(pr)} --sha ${quote(evidence.candidate_sha)} --ref ${quote(ref)}` : null;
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
  if (retained?.status === 'success' || retained?.status === 'no-run' || context.input.run && request.merge && retained) return retained;
  const current = ciSnapshot(config, { ...request, allowPreviousBase: false }, context.completedJobs);
  if (current.status === 'success' || current.status === 'pending') return current;
  return retained ?? current;
}
