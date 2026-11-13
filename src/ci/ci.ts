import { ciEvidence, ciResult, requestSchema, selectedReadiness, type CiConfig, type CiJob, type CiRequest } from './ci-evidence.js';
import { inspectRun, testedCandidateSha } from './ci-run-observation.js';
import { discoverRun } from './ci-run-selection.js';
import { observeMergeResult } from './ci-merge-result.js';
import { rethrowGithubRateLimit } from '../github/github-process.js';

/** One explicit authenticated observation; no watcher, cache, polling or production writes. */
export function ciSnapshot(config: CiConfig, request: CiRequest, completedJobs = new Map<string, CiJob[]>()) {
  const input = candidateInput(config, request);
  const { source, required, evidence } = ciEvidence(config, request, input);
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  if (!source) return finish('unavailable', 'unconfigured');
  const root = `repos/${source.repository}`;
  try {
    const testedSha = candidateRevision(root, input, evidence);
    if (testedSha === null) return finish('stale', evidence.base_sha ? 'merge_result_base_stale' : 'pr_identity_changed');
    evidence.tested_sha = testedSha;
    const observation = { source, root, input, testedSha, evidence, required, completedJobs };
    if (input.run) return inspectRun(observation, input.run);
    return discoverRun(observation);
  } catch (error) {
    rethrowGithubRateLimit(error);
    return finish('unavailable', 'github_or_payload_unavailable');
  }
}

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Guidance only: callers/operators explicitly execute a command after checking this observation. */
export function ciNext(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr = '') {
  const base = { sha: evidence.candidate_sha, ref, run: evidence.run?.html_url ?? null,
    ref_url: ref ? `https://github.com/${evidence.repository}/tree/${encodeURIComponent(ref)}` : null };
  if (evidence.status === 'success') return { ...base, state: 'verified-green', command: null, inspect: null, next: 'Reuse existing current-SHA green; no CI request needed' };
  if (evidence.status === 'pending') return { ...base, state: 'wait', command: null, inspect: null, next: 'Wait for this existing run; do not dispatch a duplicate' };
  const dispatch = dispatchSuggestion(evidence, ref, pr);
  if (evidence.reason === 'merge_result_base_stale') return { ...base, state: 'stale-merge-base', command: dispatch, inspect: null, next: 'Explicitly dispatch a factory merge for the current base and unchanged PR head; retain task-result, review and acceptance' };
  if (evidence.status === 'failure' || evidence.status === 'cancelled') return { ...base, state: 'manual-retry',
    command: dispatch,
    inspect: `gh run view ${evidence.run!.id} --repo ${quote(evidence.repository!)} --log-failed`,
    next: 'Use the failure brief, fix the failed check and run make check locally, then explicitly retry this current-SHA attempt if authorized; cancellation is not source failure' };
  if ((evidence.status === 'no-run' || evidence.status === 'stale') && ref) return { ...base, state: 'needs-ci', inspect: null,
    command: dispatch,
    next: evidence.identity === 'merge-result' ? 'CI operator: dispatch the current merge result; retain task-result, review and acceptance' : pr ? 'After the final local gate, explicitly dispatch the current ref with this expected SHA; never rerun an old SHA as proof' : 'Supply PR=N to ci-status before requesting CI' };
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
