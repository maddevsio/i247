import { TaskAdmissionBlocked } from '../../src/model/verb-refusal.js';
import { GithubTransient } from '../../src/github/limit-error.js';
import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as observation from '../../src/pr/observation.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import { bindImplementation, implementationRoute, prepareImplementationRework, registerImplementation, submitImplementation } from '../../src/task/workflow-implementation.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment, requireWorkflowCandidate, stopManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const owner = { threadId: 'worker', environment: 'environment' };
const repository = 'team/target';
const base = 'feature/architecture';
const branch = 'i247/issue-878';
const head = 'a'.repeat(40);

function observedPull(sha: string) {
  return {
    number: 17, state: 'open', draft: false, body: 'Closes #878',
    head: { ref: branch, sha, repo: { full_name: repository } },
    base: { ref: base, repo: { full_name: repository } },
  };
}

it('verifies a bound worker submission against the live exact PR and requires a distinct worktree branch', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: owner.environment, management: {
      ref: 'i247-management', params: { project: 'project', issue: 878, taskBase: base },
    } };
    config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
    const configured = {
      ...config, ci: { ...config.ci, localCheck: 'quick' as const }, topology: { ...config.topology, actors: { ...config.topology.actors, implementer: { placement: 'standalone' as const } } },
    };
    writeFileSync(path, stringify(configured));
    const key = managementKey(path);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
    const selection = vi.spyOn(admission, 'assignWorkflowTask').mockResolvedValue(assignment);
    expect(implementationRoute(path, 878)).toMatchObject({ repository, branch, base, reworkLimit: 5, localCheck: 'quick' });
    expect(() => implementationRoute(path, 879)).toThrow('No authorized implementer profile');
    await expect(bindImplementation(path, assignment, { ...owner, environment: 'foreign' })).rejects.toThrow('another T3 environment');
    const binding = vi.spyOn(receipts, 'readTaskAgentReceipt').mockResolvedValue({ runId: 'child', result: { briefingRead: false } });
    await expect(bindImplementation(path, assignment, owner)).rejects.toThrow('briefing was not confirmed');
    binding.mockResolvedValue({ runId: 'child', result: { briefingRead: true } });

    await expect(bindImplementation(path, assignment, owner)).resolves.toEqual(owner);
    await expect(bindImplementation(path, assignment, { ...owner, threadId: 'foreign' })).rejects.toThrow('owned by another worker');
    const verify = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ pr: 17, head });
    const observe = vi.spyOn(observation, 'github').mockReturnValue(observedPull(head));
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head: 'b'.repeat(40) })).rejects.toThrow('verified T3 step result');
    verify.mockResolvedValueOnce({ pr: 17, head: 'b'.repeat(40) });
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head: 'b'.repeat(40) })).rejects.toThrow('current GitHub candidate');
    await expect(submitImplementation(path, assignment, { ...owner, threadId: 'foreign' }, { pr: 17, head })).rejects.toThrow('owned by another worker');
    selection.mockResolvedValueOnce({ ...assignment, requirements: 'changed' });
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head })).rejects.toThrow('Approved requirements changed');
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head })).resolves.toEqual({ repository, pr: 17, head });
    expect(observe).toHaveBeenLastCalledWith('repos/team/target/pulls/17');
    await checkRegistration(path, assignment, observe);
    await checkRegistrationReconciliation(path, assignment, selection);
    const prior = { repository, pr: 17, head };
    const next = { ...prior, head: 'b'.repeat(40) };
    await expect(prepareImplementationRework(path, assignment, owner, prior)).resolves.toBe(true);
    await expect(prepareImplementationRework(path, assignment, { ...owner, threadId: 'foreign' }, prior)).rejects.toThrow('owned by another worker');
    await expect(submitImplementation(path, assignment, owner, prior, { attempt: 1, previous: prior })).rejects.toThrow('new head on the same');
    verify.mockResolvedValue(next);
    observe.mockReturnValue(observedPull(next.head));
    await expect(submitImplementation(path, assignment, owner, next, { attempt: 1, previous: prior })).resolves.toEqual(next);
    await expect(submitImplementation(path, assignment, owner, next, { attempt: 1, previous: prior })).resolves.toEqual(next);
    expect(verify).toHaveBeenLastCalledWith(assignment.run, 'rework-implementation-1', owner, 'open-implementer', undefined);
    await expect(submitImplementation(path, assignment, { ...owner, threadId: 'foreign' }, next, { attempt: 1, previous: prior })).rejects.toThrow('owned by another worker');
    const competing = { ...next, head: 'c'.repeat(40) };
    verify.mockResolvedValueOnce(competing);
    observe.mockReturnValueOnce(observedPull(competing.head));
    await expect(submitImplementation(path, assignment, owner, competing, { attempt: 1, previous: prior })).rejects.toThrow('recorded workflow candidate');
    await expect(requireWorkflowCandidate(config, key, assignment, prior)).rejects.toThrow('recorded workflow candidate');
    await expect(prepareImplementationRework(path, assignment, owner, prior)).rejects.toThrow('recorded workflow candidate');

    delete configured.t3?.management?.params.taskBase;
    configured.t3!.management!.reworkLimit = 0;
    writeFileSync(path, stringify(configured));
    observe.mockReturnValueOnce({ default_branch: 'trunk' });
    expect(implementationRoute(path, 878)).toMatchObject({ base: 'trunk', branch, reworkLimit: 0 });
    expect(observe).toHaveBeenLastCalledWith('repos/team/target');
    await checkStoppedSubmission(configured, path, assignment, next, competing);
  });
});

async function checkRegistration(path: string, assignment: Parameters<typeof registerImplementation>[1],
  observe: ReturnType<typeof vi.mocked<typeof observation.github>>) {
  const register = (signal?: AbortSignal) => registerImplementation(path, assignment, owner, { pr: 17, head }, null, 'implement-approved-issue', signal);
  observe.mockImplementationOnce(() => { throw Object.assign(new Error('GitHub request failed'), { stderr: 'gh: Not Found (HTTP 404)' }); });
  await expect(register()).resolves.toEqual({ refusal: `GitHub PR #17 was not found in ${repository}. Submit the number and head SHA of the open PR for this assignment.` });
  observe.mockReturnValueOnce({ ...observedPull(head), draft: true });
  await expect(register()).resolves.toEqual({ refusal: 'GitHub PR #17 must be open and ready for review with a valid head and base.' });
  await expect(register()).resolves.toEqual({ candidate: { repository, pr: 17, head } });
  observe.mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
  await expect(register()).rejects.toThrow('GitHub unavailable');
  for (const delay of [undefined, 4_000]) {
    observe.mockImplementationOnce(() => { throw new GithubTransient('GitHub temporarily unavailable', delay); });
    await expect(register()).resolves.toEqual({ retryAfterMs: delay ?? 2_000 });
  }
  await expect(register(AbortSignal.abort(new Error('STOP')))).rejects.toThrow('STOP');

}

async function checkRegistrationReconciliation(path: string, assignment: Parameters<typeof registerImplementation>[1],
  selection: ReturnType<typeof vi.mocked<typeof admission.assignWorkflowTask>>) {
  const approval = vi.spyOn(admission, 'approvedWorkflowRequirements');
  const next = 'b'.repeat(64);
  try {
    for (const [requirements, expected] of [
      [next, { reconcile: next, retiredHead: head }],
      [assignment.requirements, { retryAfterMs: 2_000 }],
    ] as const) {
      selection.mockRejectedValueOnce(new admission.WorkflowRequirementsChanged('Snapshot changed'));
      approval.mockReturnValueOnce(requirements);
      await expect(registerImplementation(path, assignment, owner, { pr: 17, head }, null, 'implement-approved-issue')).resolves.toEqual(expected);
    }
    selection.mockRejectedValueOnce(new admission.WorkflowRequirementsChanged('Ready confirmation pending'));
    approval.mockImplementationOnce(() => { throw new TaskAdmissionBlocked('READY must be reapplied'); });
    await expect(registerImplementation(path, assignment, owner, { pr: 17, head }, null, 'implement-approved-issue'))
      .resolves.toEqual({ blocked: 'READY must be reapplied' });
  } finally { approval.mockRestore(); }
}

async function checkStoppedSubmission(config: Parameters<typeof stopManagement>[0], path: string, assignment: Parameters<typeof submitImplementation>[1], previous: Parameters<typeof prepareImplementationRework>[3], next: typeof previous) {
  config.t3!.management!.params.taskBase = base;
  writeFileSync(path, stringify(config));
  await stopManagement(config, managementKey(path));
  await expect(prepareImplementationRework(path, assignment, owner, previous)).rejects.toThrow('STOP is active');
  expect(() => implementationRoute(path, 878)).toThrow('STOP is active');
  vi.mocked(receipts.verifyTaskAgentReceipt).mockResolvedValue(next);
  vi.mocked(observation.github).mockReturnValue(observedPull(next.head));
  await expect(submitImplementation(path, assignment, owner, next, { attempt: 2, previous })).resolves.toEqual(next);
  vi.mocked(admission.assignWorkflowTask).mockRejectedValueOnce(new admission.WorkflowRequirementsChanged('STOP with stale snapshot'));
  await expect(registerImplementation(path, assignment, owner, next, null, 'implement-approved-issue'))
    .resolves.toEqual({ stopped: true, retiredHead: next.head });
}

it.each(['overlap-green', 'overlap-review', 'overlap-review-exhausted', 'overlap-stale', 'sequential-review', 'supervisor-handoff', 'ci', 'review', 'acceptance', 'infra', 'delivery', 'delivery-stage-exhausted', 'delivery-closure-exhausted', 'delivery-notice-refusal', 'delivery-notice-legacy-refusal', 'delivery-notice-legacy-delivered-retry', 'delivery-notice-refusal-failed', 'delivery-notice-refusal-confirmed-on-retry', 'delivery-notice-stop-before', 'delivery-notice-stop-after', 'delivery-notice-interrupted-confirmation', 'delivery-stop', 'delivery-recheck-stopped', 'delivery-recheck-suspended', 'resume-delivery', 'resume-cancel-stop', 'resume-cancel-stop-race', 'parallel-delivery', 'parallel-delivery-base-moved', 'queue-admission-failure', 'queue-refill', 'declarative-ready-docs', 'declarative-missing-briefing', 'declarative-delivery-correction', 'declarative-product-rejection', 'declarative-project-delivery', 'declarative-project-base-refresh', 'declarative-green', 'declarative-rework', 'declarative-decision-revision-change', 'declarative-review-rework-stop', 'declarative-ci-transient', 'declarative-ci-infra-blocker', 'declarative-ci-startup-outage', 'declarative-ci-confirmed-failure', 'invalid-submission', 'invalid-exhausted', 'registration-retry', 'approved-scope-change', 'approved-scope-stop', 'approved-scope-resume', 'management-title', 'management-role-context', 'periodic-role', 'queue-invalid-exhausted', 'queue-ready-observation', 'queue-intake', 'resume-candidate', 'resume-local-commit', 'resume-replacement-head', 'resume-review-conflict', 'stop-pending-ci', 'stop-after-resumed-rework', 'acceptance-limit', 'infinite', 'read-recovery', 'read-exhausted', 'infra-retry', 'infra-fix', 'infra-invalid', 'infra-no-decision', 'infra-wrong-worker', 'initial-no-run', 'initial-stale', 'pr-conflict', 'base-retry', 'base-fix', 'base-wrong-worker-fix', 'base-wrong-worker-retry'])('continues the same workflow for actionable %s results only', cause => {
  const probe = fileURLToPath(new URL('../fixtures/workflow-implementation/probe.mjs', import.meta.url));
  const loader = ['delivery-notice-legacy-delivered-retry', 'delivery-notice-refusal-failed', 'delivery-notice-refusal-confirmed-on-retry', 'delivery-notice-stop-before', 'delivery-notice-interrupted-confirmation', 'declarative-ready-docs', 'declarative-missing-briefing', 'declarative-delivery-correction', 'declarative-product-rejection', 'declarative-project-delivery', 'declarative-project-base-refresh', 'management-role-context'].includes(cause) ? ['--import', 'tsx'] : ['--experimental-strip-types'];
  expect(() => execFileSync(process.execPath, [...loader, probe, cause], { stdio: 'pipe' })).not.toThrow();
});

it('admits a coordinator only after reading and reporting each required CLI section', () => {
  const probe = fileURLToPath(new URL('../fixtures/workflow-implementation/probe.mjs', import.meta.url));
  expect(() => execFileSync(process.execPath, ['--import', 'tsx', probe, 'coordinator-startup'], { stdio: 'pipe' })).not.toThrow();
});

it('continues four concurrent workflows while one retries a CI observation', async () => {
  const probe = fileURLToPath(new URL('../fixtures/workflow-implementation/probe.mjs', import.meta.url));
  const run = promisify(execFile);
  const results = await Promise.all(['read-recovery', 'green', 'green', 'green'].map(cause =>
    run(process.execPath, ['--experimental-strip-types', probe, cause])));
  expect(results.map(result => (JSON.parse(result.stdout) as { workSteps: string[] }).workSteps)).toEqual(
    Array.from({ length: 4 }, () => ['implement-approved-issue']),
  );
});
