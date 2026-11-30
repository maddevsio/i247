import { runWorkflowCheck } from '../runtime/workflow-check-process.js';
import { observeBaseBranch } from './ci-merge-result.js';
import { ciSnapshot } from '../ci/ci.js';
import { dispatchCi } from '../ci/queue-ci.js';
import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireWorkflowWriter } from '../task/writer-release.js';
import { assertManagementRunning, managementKey, requireWorkflowCandidate, type WorkflowAssignment, type WorkflowCandidate } from '../runtime/management-state.js';
import { implementationRoute, verifyWorkflowPull } from '../task/workflow-implementation.js';

export function checkWorkflowCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, requestDispatch: boolean, signal?: AbortSignal) {
  return signal
    ? runWorkflowCheck<Awaited<ReturnType<typeof observeWorkflowCi>>>(new URL(import.meta.url), 'checkWorkflowCi', [configPath, assignment, candidate, requestDispatch], signal)
    : observeWorkflowCi(configPath, assignment, candidate, requestDispatch);
}

async function observeWorkflowCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, requestDispatch: boolean) {
  const config = loadConfig(configPath);
  const contract = config.githubReadiness;
  const source = contract?.ciSource;
  if (!source || source.repository.toLowerCase() !== candidate.repository.toLowerCase()) {
    throw new VerbRefusal('No trusted CI workflow is configured for this candidate repository.');
  }
  await requireWorkflowCandidate(config, managementKey(configPath), assignment, candidate);
  const request = { project: config.id, sha: candidate.head, pr: String(candidate.pr) };
  const route = implementationRoute(configPath, assignment.issue);
  const state = ciSnapshot(config, request);
  const mayDispatch = state.status === 'no-run' || state.reason === 'merge_result_base_stale';
  const result = requestDispatch && mayDispatch ? await dispatchWorkflowCi(configPath, config, assignment, candidate, route, state) : state;
  const baseRef = verifyWorkflowPull(route, assignment.issue, candidate);
  requireExactSuccess(result, candidate, source.workflow, baseRef);
  const rework = actionableCiFailure(result, candidate, source.workflow, baseRef);
  assertManagementRunning(config, configPath);
  return {
    status: result.status, reason: result.reason, rework,
    tested: result.tested_sha, base: result.base_sha,
    run: result.run?.html_url ?? null,
    waitMs: config.ci.waitInitialMs,
    attempts: Math.ceil(config.ci.waitTimeoutMs / config.ci.waitInitialMs),
    wait: result.status === 'pending' || result.status === 'no-run',
  };
}

const candidateCheckSteps = new Set([
  'Check repository structure', 'Validate architecture decisions', 'Lint and type-check source and tests',
  'Check for duplicate code', 'Check for dead code', 'Enforce code quality limits', 'Run tests with full coverage',
  'Build CLI', 'Verify built CLI smoke in full test results', 'Launcher and offline package smoke', 'Run conformance matrix',
]);

function actionableCiFailure(result: ReturnType<typeof ciSnapshot>, candidate: WorkflowCandidate, workflow: string, baseRef: string) {
  if (result.status !== 'failure' || !result.run || !result.base_sha || !result.tested_sha || result.candidate_sha !== candidate.head ||
      result.repository?.toLowerCase() !== candidate.repository.toLowerCase() || result.pr !== String(candidate.pr) ||
      result.workflow !== workflow || !matchesWorkflowBase(result, candidate.repository, baseRef)) return null;
  const step = result.jobs.filter(job => result.required_jobs.includes(job.name) && job.conclusion === 'failure')
    .flatMap(job => job.steps ?? []).find(step => step.status === 'completed' && step.conclusion === 'failure' && candidateCheckSteps.has(step.name));
  return step ? `${step.name}: ${result.run.html_url}` : null;
}

function requireExactSuccess(result: ReturnType<typeof ciSnapshot>, candidate: WorkflowCandidate, workflow: string, baseRef: string) {
  if (result.status !== 'success') return;
  if (!result.tested_sha || !result.run || result.candidate_sha !== candidate.head || result.pr !== String(candidate.pr)
    || result.repository?.toLowerCase() !== candidate.repository.toLowerCase() || result.workflow !== workflow
    || !matchesWorkflowBase(result, candidate.repository, baseRef)) {
    throw new VerbRefusal('Successful CI does not identify the recorded workflow candidate.');
  }
}

async function dispatchWorkflowCi(configPath: string, config: ReturnType<typeof loadConfig>, assignment: WorkflowAssignment, candidate: WorkflowCandidate, route: ReturnType<typeof implementationRoute>, state: ReturnType<typeof ciSnapshot>) {
  await requireWorkflowWriter(config, configPath, assignment.run, 'task');
  return dispatchCi(config, config.id, candidate.pr, candidate.head, route.branch, state, 'ordinary', undefined, snapshot => {
    assertManagementRunning(config, configPath);
    const baseRef = verifyWorkflowPull(route, assignment.issue, candidate);
    if (!matchesWorkflowBase(snapshot, candidate.repository, baseRef)) {
      throw new VerbRefusal('CI dispatch snapshot does not match the current assigned PR base.');
    }
    assertManagementRunning(config, configPath);
  });
}


function matchesWorkflowBase(snapshot: ReturnType<typeof ciSnapshot>, repository: string, ref: string) {
  return snapshot.identity !== 'merge-result' || snapshot.base_ref === ref && snapshot.base_sha === observeBaseBranch(`repos/${repository}`, ref);
}
