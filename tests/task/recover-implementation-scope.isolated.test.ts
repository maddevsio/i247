import { requirements } from '../../src/publication/github-requirements.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { canonicalState } from '../fixtures/github-fixture.js';
import * as processes from 'node:child_process';
import { loadConfig } from '../../src/config/config-file.js';
import { runCli } from '../../src/cli/cli.js';
import { beginImplementationRecovery, finishImplementationRecovery } from '../../src/runtime/recover-implementation.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as observations from '../../src/pr/pr-observation.js';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import { nativeIssueSchema } from '../../src/native/native-schema.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import { recoverImplementationScope } from '../../src/task/recover-implementation-scope.js';
import { bindWorkflowImplementer, managementKey, readWorkflowTaskState, recordManagementRun, stopManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('node:child_process', { spy: true });

const owner = { threadId: 'coordinator', environment: 'fixture' };
const url = 'https://github.com/team/target/issues/878';
const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
const task = nativeIssueSchema.parse({
  id: 'issue', number: 878, url, state: 'OPEN', parent: null, issueType: { id: 'task', name: 'Task' },
  blockedBy: empty, blocking: empty, subIssues: empty, issueFieldValues: empty,
});
const issue = { number: task.number, html_url: url, state: 'open', labels: [{ name: 'ready' }] };

async function verifyRecoveryPublication(
  input: Parameters<typeof finishImplementationRecovery>[0], run: string,
  assignment: Parameters<typeof finishImplementationRecovery>[2], observation: ReturnType<typeof mockIssue>, body: string,
) {
  const candidate = { pr: 17, head: 'a'.repeat(40) };
  const recoveryReceipt = vi.spyOn(receipts, 'verifyImplementationRecoveryAgent');
  recoveryReceipt.mockRejectedValueOnce(new Error('Foreign worker receipt')).mockResolvedValue(candidate);
  await expect(finishImplementationRecovery(input, run, assignment, candidate)).rejects.toThrow('Foreign worker receipt');
  await expect(finishImplementationRecovery(input, run, assignment, { ...candidate, pr: 18 })).rejects.toThrow('differs from');
  expect(readWorkflowTaskState(loadConfig(input.configPath), input.configPath, assignment.issue)?.candidate).toBeNull();
  observation.mockImplementation(route => route.endsWith('/pulls/17') ? {
    number: 17, state: 'open', draft: false, body: 'Closes #878',
    head: { ref: 'i247/issue-878', sha: candidate.head, repo: { full_name: 'team/target' } },
    base: { ref: 'main', repo: { full_name: 'team/target' } },
  } : { ...issue, body });
  await expect(finishImplementationRecovery(input, run, assignment, candidate)).resolves.toEqual({ ...candidate, repository: 'team/target' });
}

function mockIssue(body: string) {
  return vi.spyOn(observations, 'github').mockReturnValue({ ...issue, body });
}

it('refreshes the active queue scope only for the original bound worker and honors STOP', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: 'fixture', management: {
      ref: 'i247-management', exclusiveAssignmentAuthority: true, params: { project: 'fixture', taskBase: 'main' },
    } };
    config.tasks.maxActive = 1;
    config.githubReadiness!.testFixture = true;
    config.roles.dispatcher.permissions.push('task.assign', 'work.submit');
    writeFileSync(path, stringify(config));
    const key = managementKey(path);
    const runId = 'queue-run';
    await recordManagementRun(config, key, () => ({ runId, workflow: 'i247-management', status: 'running' }));
    const assignment = (await recordQueueAssignment(config, key, {
      parent: runId, coordinator: owner, checkpoint: 'queue-recovery', issue: 878,
    }, () => ({ requirements: 'old-scope', external: [] })))!;
    const worker = { threadId: 'implementer', environment: owner.environment };
    await bindWorkflowImplementer(config, key, assignment, worker);
    vi.spyOn(receipts, 'readImplementationRecovery').mockResolvedValue({ run: 'child', checkpoint: 'record-candidate-0' });
    vi.spyOn(taskFieldsDriver(), 'readIssue').mockReturnValue(task);
    const body = 'Corrected requirements';
    const approved = requirements(body);
    const { hash } = approved;
    const original = { ...canonicalState(878), issue: url, assignment: null, binding: null, requirements: requirements('Unchanged approved text') };
    const observation = mockIssue(replaceBodyState(body, original));
    await expect(recoverImplementationScope(path, assignment, worker, hash)).rejects.toThrow('approved managed snapshot');
    observation.mockReturnValue({ ...issue, body: replaceBodyState(body, { ...original, requirements: approved }) });
    await expect(recoverImplementationScope(path, assignment, worker, 'different')).rejects.toThrow('Approved requirements changed');
    await expect(recoverImplementationScope(path, assignment, { ...worker, threadId: 'foreign' }, hash)).rejects.toThrow('assigned worker');
    const refreshed = { ...assignment, requirements: hash };
    const run = { runId: 'one-recovery-run', workflow: 'i247-recover-implementation', status: 'running' };
    const execute = vi.mocked(processes.execFileSync);
    const launches = new Map<string, string>();
    execute.mockImplementation((...[, args]) => {
      const flags = args as string[];
      const idempotencyKey = flags[flags.indexOf('--key') + 1];
      const previous = launches.get(idempotencyKey);
      if (previous) return previous;
      const result = JSON.stringify({ run });
      launches.set(idempotencyKey, result);
      throw new Error('Lost launch response');
    });
    const output = vi.fn();
    const args = ['start', '--mode', 'recover-implementation', '--config', path, '--session', owner.threadId, '--issue', '878', '--sha', hash];
    await expect(runCli([...args.slice(0, -1), '0'.repeat(64)], output)).rejects.toThrow('Approved requirements changed');
    expect(execute).not.toHaveBeenCalled();
    await expect(runCli(args, output)).rejects.toThrow('Lost launch response');
    await runCli(args, output);
    await runCli(args, output);
    expect({ runs: launches.size, requests: execute.mock.calls.length }).toEqual({ runs: 1, requests: 2 });
    expect(output.mock.lastCall?.[0]).toContain(run.runId);
    const input = { configPath: path, assignment, worker, requirements: hash };
    await expect(beginImplementationRecovery(input, run.runId)).resolves.toMatchObject({ assignment: refreshed });
    await expect(beginImplementationRecovery(input, run.runId)).resolves.toMatchObject({ assignment: refreshed });
    expect(readWorkflowTaskState(config, path, 878)).toMatchObject({ assignment: refreshed, ...worker });
    await verifyRecoveryPublication(input, run.runId, refreshed, observation, replaceBodyState(body, { ...original, requirements: approved }));
    await stopManagement(config, key);
    await expect(runCli(args, output)).rejects.toThrow('STOP is active');
    await expect(recoverImplementationScope(path, assignment, worker, hash)).rejects.toThrow('STOP is active');
  });
});
