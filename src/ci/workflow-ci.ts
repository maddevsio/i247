import { observeCleanBaseCi, type CiCarryover } from './clean-base-ci.js';
import { runWorkflowCheck } from '../runtime/workflow-check-process.js';
import { observeBaseBranch } from './merge-result.js';
import { ciObservationFailure, ciSnapshot } from './ci.js';
import { ciEvidence, ciResult, requestSchema, type CiRequest } from './evidence.js';
import { dispatchCi } from '../ci/queue-ci.js';
import { loadConfig } from '../config/file.js';
import { baseBehind } from '../pr/observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { bindWorkflowDispatchWriter } from '../task/writer-release.js';
import { assertManagementRunning, managementKey, requireWorkflowCandidate, type WorkflowAssignment, type WorkflowCandidate } from '../runtime/management-state.js';
import { implementationRoute, verifyWorkflowPull } from '../task/workflow-implementation.js';

type Snapshot = ReturnType<typeof ciSnapshot>;
type CiContext = { configPath: string; config: ReturnType<typeof loadConfig>; assignment: WorkflowAssignment; candidate: WorkflowCandidate; workflow: string };
type RetainedRun = { runId: number | null; tested: string | null; base: string | null };

type ObservationOptions = { retained?: RetainedRun; retryRun?: number; afterRun?: number };

export function checkWorkflowCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, requestDispatch: boolean,
  options: ObservationOptions | AbortSignal = {}, cancellation?: AbortSignal) {
  const legacySignal = options instanceof AbortSignal;
  const signal = legacySignal ? options : cancellation;
  const observation = legacySignal ? {} : options;
  return signal
    ? runWorkflowCheck<Awaited<ReturnType<typeof observeCandidateCi>>>(new URL(import.meta.url), 'checkWorkflowCi', [configPath, assignment, candidate, requestDispatch, observation], signal)
    : observeCandidateCi(configPath, assignment, candidate, requestDispatch, observation);
}

async function observeCandidateCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, requestDispatch: boolean,
  observation: ObservationOptions): Promise<ReturnType<typeof receipt> & { carryover?: CiCarryover }> {
  const config = loadConfig(configPath);
  const source = config.githubReadiness?.ciSource;
  if (!source || source.repository.toLowerCase() !== candidate.repository.toLowerCase()) {
    throw new VerbRefusal('No trusted CI workflow is configured for this candidate repository.');
  }
  await requireWorkflowCandidate(config, managementKey(configPath), assignment, candidate);
  const result = observeCandidate({ configPath, config, assignment, candidate, workflow: source.workflow }, requestDispatch, observation);
  assertManagementRunning(config, configPath);
  return result;
}

function observeCandidate(context: CiContext, requestDispatch: boolean, { retained, retryRun, afterRun }: { retained?: RetainedRun; retryRun?: number; afterRun?: number }) {
  const { config, candidate } = context;
  const run = retained?.runId ?? retryRun;
  const request = { project: config.id, sha: candidate.head, pr: String(candidate.pr), afterRun, run: run ? String(run) : '' };
  const state = bindHeadBase(context, observeWorkflowCi(config, request));
  if (state.status === 'unavailable') return receipt(config, state);
  const verify = checkedPull(context, state, retained);
  if (verify.movedBase) return changedRevision(config, { ...state, base_sha: verify.movedBase }, retained!);
  if (verify.failure) return receipt(config, { ...state, status: 'unavailable', reason: verify.failure });
  if (verify.conflict) return receipt(config, state, verify.rework);
  if (retained && !sameRevision(state, retained)) return changedRevision(config, state, retained);
  if (retryRun !== undefined) return retryStartupFailure(context, state, verify.route!, request, retryRun);
  return dispatchOrCarry(context, state, verify, requestDispatch);
}

function dispatchOrCarry(context: CiContext, state: Snapshot, verify: ReturnType<typeof checkedPull>, requestDispatch: boolean) {
  const { config, candidate } = context;
  const mayDispatch = state.status === 'no-run' || state.reason === 'merge_result_base_stale';
  if (state.status === 'no-run' && state.base_sha) {
    const carried = observeCleanBaseCi(config, context.configPath, context.assignment, candidate, state.base_sha);
    if (carried) return { ...receipt(config, { ...state, status: 'success', reason: 'clean_base_ci_carryover', run: carried.snapshot.run }),
      carryover: carried.carryover };
  }
  const result = requestDispatch && mayDispatch ? dispatchWorkflowCi(context, verify.route!, state) : state;
  return result === state ? receipt(config, state, verify.rework, isStartupFailure(state)) : checkedReceipt(context, result);
}

function bindHeadBase({ configPath, config, assignment, candidate }: CiContext, state: Snapshot): Snapshot {
  if (config.delivery.freshness !== 'head-contains-base' || !state.tested_sha || state.status === 'unavailable' || state.status === 'stale') return state;
  const { base: ref } = implementationRoute(configPath, assignment.issue);
  const sha = observeBaseBranch(`repos/${candidate.repository}`, ref);
  if (baseBehind(candidate, { head: { sha: candidate.head }, base: { sha } }, true) !== 0) {
    return { ...state, status: 'stale', reason: 'head_behind_main' };
  }
  return { ...state, base_ref: ref, base_sha: sha };
}

function changedRevision(config: ReturnType<typeof loadConfig>, state: Snapshot, retained: RetainedRun) {
  const baseMoved = state.identity === 'merge-result' && state.base_sha !== null && retained.base !== null && state.base_sha !== retained.base;
  return receipt(config, { ...state, status: 'stale', reason: baseMoved ? 'retained_ci_base_changed' : 'retained_ci_revision_changed' });
}

function sameRevision(state: Snapshot, retained: RetainedRun) {
  return state.tested_sha === retained.tested && state.base_sha === retained.base;
}

function isStartupFailure(state: Snapshot) {
  return state.status === 'failure' && state.reason === 'startup_failure';
}

function retryStartupFailure(context: CiContext, state: Snapshot, route: ReturnType<typeof implementationRoute>, request: CiRequest, previous: number) {
  const { config } = context;
  if (!isStartupFailure(state) || state.run?.id !== previous) return receipt(config, state);
  const newer = observeWorkflowCi(config, { ...request, run: '', afterRun: previous });
  if (newer.status === 'no-run') {
    dispatchWorkflowCi(context, route, state);
    return receipt(config, { ...state, status: 'no-run', reason: 'retry_requested', run: null });
  }
  return checkedReceipt(context, newer);
}

function checkedReceipt(context: CiContext, state: Snapshot) {
  if (state.status === 'unavailable') return receipt(context.config, state);
  const checked = bindHeadBase(context, state);
  const live = checkedPull(context, checked);
  return receipt(context.config, live.failure ? { ...checked, status: 'unavailable', reason: live.failure } : checked, live.rework);
}

function observeWorkflowCi(config: ReturnType<typeof loadConfig>, request: CiRequest) {
  try {
    return ciSnapshot(config, request);
  } catch (error) {
    const reason = ciObservationFailure(error);
    if (!reason) throw error;
    const { evidence } = ciEvidence(config, request, requestSchema.parse(request));
    return ciResult(evidence, 'unavailable', reason);
  }
}

function checkedPull({ configPath, config, assignment: { issue }, candidate, workflow }: CiContext, state: Snapshot, retained?: RetainedRun) {
  try {
    const route = implementationRoute(configPath, issue);
    const base = verifyWorkflowPull(route, issue, candidate);
    if (state.status === 'stale' && state.reason === 'pr_conflicts') {
      return { route, conflict: true, rework: `Resolve the confirmed PR conflict against the current origin/${base}.`, failure: null };
    }
    if (config.workflow?.management && state.reason === 'head_behind_main') {
      return { route, rework: `Merge the current origin/${base} into the candidate branch and submit the resulting head.`, failure: null };
    }
    const movedBase = movedBaseAfterObservation(state, candidate.repository, base, retained);
    if (movedBase) return { movedBase, failure: null };
    requireExactSuccess(state, candidate, workflow, base);
    const rework = actionableCiFailure(state, candidate, workflow, base);
    if (isStartupFailure(state) && !hasExactIdentity(state, candidate, workflow, base)) {
      throw new VerbRefusal('CI startup failure does not identify the recorded workflow candidate.');
    }
    return { route, rework, failure: null };
  } catch (error) {
    const failure = ciObservationFailure(error);
    if (!failure) throw error;
    return { failure };
  }
}

function movedBaseAfterObservation(state: Snapshot, repository: string, base: string, retained?: RetainedRun) {
  if (state.status !== 'success' || state.identity !== 'merge-result' || state.base_ref !== base || !retained?.base) return null;
  const liveBase = observeBaseBranch(`repos/${repository}`, base);
  return liveBase === retained.base ? null : liveBase;
}

function receipt(config: ReturnType<typeof loadConfig>, result: Snapshot, rework: string | null = null, retryable = false) {
  return {
    status: result.status, reason: result.reason, rework, retryable,
    tested: result.tested_sha, base: result.base_sha,
    run: result.run?.html_url ?? null, runId: result.run?.id ?? null,
    waitMs: config.ci.waitInitialMs, waitMaxMs: config.ci.waitMaxMs, timeoutMs: config.ci.waitTimeoutMs,
    attempts: Math.ceil(config.ci.waitTimeoutMs / config.ci.waitInitialMs),
    wait: result.status === 'pending' || result.status === 'no-run' || retryableRead(result),
  };
}

function retryableRead(result: Snapshot) {
  return result.status === 'unavailable' && [
    'github_read_failed', 'github_rate_limited', 'invalid_github_payload', 'github_or_payload_unavailable', 'incomplete_jobs', 'incomplete_runs',
  ].includes(result.reason);
}

const candidateCheckSteps = new Set([
  'Check repository structure', 'Validate architecture decisions', 'Lint and type-check source and tests',
  'Check for duplicate code', 'Check for dead code', 'Enforce code quality limits', 'Run tests with full coverage',
  'Build CLI', 'Verify built CLI smoke in full test results', 'Launcher and offline package smoke', 'Run conformance matrix',
]);

function actionableCiFailure(result: ReturnType<typeof ciSnapshot>, candidate: WorkflowCandidate, workflow: string, baseRef: string) {
  if (result.status !== 'failure' || !result.base_sha || !hasExactIdentity(result, candidate, workflow, baseRef)) return null;
  const step = result.jobs.filter(job => result.required_jobs.includes(job.name) && job.conclusion === 'failure')
    .flatMap(job => job.steps ?? []).find(step => step.status === 'completed' && step.conclusion === 'failure' && candidateCheckSteps.has(step.name));
  return step ? `${step.name}: ${result.run!.html_url}` : null;
}

function hasExactIdentity(result: Snapshot, candidate: WorkflowCandidate, workflow: string, baseRef: string) {
  return Boolean(result.tested_sha && result.run && result.candidate_sha === candidate.head && result.pr === String(candidate.pr)
    && result.repository?.toLowerCase() === candidate.repository.toLowerCase() && result.workflow === workflow
    && matchesWorkflowBase(result, candidate.repository, baseRef));
}

function requireExactSuccess(result: Snapshot, candidate: WorkflowCandidate, workflow: string, baseRef: string) {
  if (result.status === 'success' && !hasExactIdentity(result, candidate, workflow, baseRef)) {
    throw new VerbRefusal('Successful CI does not identify the recorded workflow candidate.');
  }
}

function dispatchWorkflowCi({ configPath, config, assignment, candidate }: CiContext, route: ReturnType<typeof implementationRoute>, state: Snapshot) {
  const verifyWriter = bindWorkflowDispatchWriter(config, configPath, assignment.run);
  const beforeWrite = () => {
    verifyWriter();
    assertManagementRunning(config, configPath);
  };
  return dispatchCi(config, config.id, candidate.pr, candidate.head, route.branch, state, 'ordinary', undefined, snapshot => {
    assertManagementRunning(config, configPath);
    const baseRef = verifyWorkflowPull(route, assignment.issue, candidate);
    if (!matchesWorkflowBase(snapshot, candidate.repository, baseRef)) {
      throw new VerbRefusal('CI dispatch snapshot does not match the current assigned PR base.');
    }
    assertManagementRunning(config, configPath);
  }, beforeWrite);
}


function matchesWorkflowBase(snapshot: ReturnType<typeof ciSnapshot>, repository: string, ref: string) {
  return snapshot.identity !== 'merge-result' || snapshot.base_ref === ref && snapshot.base_sha === observeBaseBranch(`repos/${repository}`, ref);
}
