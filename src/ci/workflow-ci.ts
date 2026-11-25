import { observeBaseBranch } from './ci-merge-result.js';
import { ciSnapshot } from '../ci/ci.js';
import { dispatchCi } from '../ci/queue-ci.js';
import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { assertManagementRunning, managementKey, requireWorkflowCandidate, type WorkflowAssignment, type WorkflowCandidate } from '../runtime/management-state.js';
import { implementationRoute, verifyWorkflowPull } from '../task/workflow-implementation.js';

export async function checkWorkflowCi(configPath: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, requestDispatch: boolean) {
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
  const result = requestDispatch && mayDispatch ? dispatchWorkflowCi(configPath, config, assignment, candidate, route, state) : state;
  const baseRef = verifyWorkflowPull(route, assignment.issue, candidate);
  requireExactSuccess(result, candidate, source.workflow, baseRef);
  return {
    status: result.status, reason: result.reason,
    tested: result.tested_sha, base: result.base_sha,
    run: result.run?.html_url ?? null,
    waitMs: config.policy.ciWaitInitialMs,
    attempts: Math.ceil(config.policy.ciWaitTimeoutMs / config.policy.ciWaitInitialMs),
    wait: result.status === 'pending' || result.status === 'no-run',
  };
}

function requireExactSuccess(result: ReturnType<typeof ciSnapshot>, candidate: WorkflowCandidate, workflow: string, baseRef: string) {
  if (result.status !== 'success') return;
  if (!result.tested_sha || !result.run || result.candidate_sha !== candidate.head || result.pr !== String(candidate.pr)
    || result.repository?.toLowerCase() !== candidate.repository.toLowerCase() || result.workflow !== workflow
    || !matchesWorkflowBase(result, candidate.repository, baseRef)) {
    throw new VerbRefusal('Successful CI does not identify the recorded workflow candidate.');
  }
}

function dispatchWorkflowCi(configPath: string, config: ReturnType<typeof loadConfig>, assignment: WorkflowAssignment, candidate: WorkflowCandidate, route: ReturnType<typeof implementationRoute>, state: ReturnType<typeof ciSnapshot>) {
  requireReleasedWriter(config.githubReadiness!.testFixture, configPath);
  return dispatchCi(config, config.id, candidate.pr, candidate.head, route.branch, state, 'ordinary', undefined, snapshot => {
    assertManagementRunning(config, configPath);
    const baseRef = verifyWorkflowPull(route, assignment.issue, candidate);
    if (!matchesWorkflowBase(snapshot, candidate.repository, baseRef)) {
      throw new VerbRefusal('CI dispatch snapshot does not match the current assigned PR base.');
    }
  });
}


function matchesWorkflowBase(snapshot: ReturnType<typeof ciSnapshot>, repository: string, ref: string) {
  return snapshot.identity !== 'merge-result' || snapshot.base_ref === ref && snapshot.base_sha === observeBaseBranch(`repos/${repository}`, ref);
}
