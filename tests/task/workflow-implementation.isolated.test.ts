import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as observation from '../../src/pr/pr-observation.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import { bindImplementation, implementationRoute, submitImplementation } from '../../src/task/workflow-implementation.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const owner = { threadId: 'worker', environment: 'environment' };
const repository = 'team/target';
const base = 'feature/architecture';
const branch = 'i247/issue-878';
const head = 'a'.repeat(40);

it('verifies a bound worker submission against the live exact PR and requires a distinct worktree branch', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: owner.environment, management: {
      ref: 'i247-management', params: { project: 'project', issue: 878, taskBase: base },
    } };
    config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
    const configured = {
      ...config, topology: { ...config.topology, actors: { ...config.topology.actors, implementer: { placement: 'standalone' } } },
    };
    writeFileSync(path, stringify(configured));
    const key = managementKey(path);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
    const selection = vi.spyOn(admission, 'assignWorkflowTask').mockResolvedValue(assignment);
    expect(implementationRoute(path, 878)).toMatchObject({ repository, branch, base });
    expect(() => implementationRoute(path, 879)).toThrow('No authorized implementer profile');
    await expect(bindImplementation(path, assignment, { ...owner, environment: 'foreign' })).rejects.toThrow('another T3 environment');
    const binding = vi.spyOn(receipts, 'readTaskAgentReceipt').mockResolvedValue({ runId: 'child', result: { briefingRead: false } });
    await expect(bindImplementation(path, assignment, owner)).rejects.toThrow('briefing was not confirmed');
    binding.mockResolvedValue({ runId: 'child', result: { briefingRead: true } });

    await expect(bindImplementation(path, assignment, owner)).resolves.toEqual(owner);
    await expect(bindImplementation(path, assignment, { ...owner, threadId: 'foreign' })).rejects.toThrow('owned by another worker');
    const verify = vi.spyOn(receipts, 'verifyTaskAgentReceipt').mockResolvedValue({ pr: 17, head });
    const observe = vi.spyOn(observation, 'github').mockReturnValue({
      number: 17, state: 'open', draft: false, body: 'Closes #878',
      head: { ref: branch, sha: head, repo: { full_name: repository } },
      base: { ref: base, sha: head, repo: { full_name: repository } },
    });
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head: 'b'.repeat(40) })).rejects.toThrow('verified T3 step result');
    verify.mockResolvedValueOnce({ pr: 17, head: 'b'.repeat(40) });
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head: 'b'.repeat(40) })).rejects.toThrow('current GitHub candidate');
    await expect(submitImplementation(path, assignment, { ...owner, threadId: 'foreign' }, { pr: 17, head })).rejects.toThrow('owned by another worker');
    selection.mockResolvedValueOnce({ ...assignment, requirements: 'changed' });
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head })).rejects.toThrow('Approved requirements changed');
    await expect(submitImplementation(path, assignment, owner, { pr: 17, head })).resolves.toEqual({ repository, pr: 17, head });
    expect(observe).toHaveBeenLastCalledWith('repos/team/target/pulls/17');

    delete configured.t3?.management?.params.taskBase;
    writeFileSync(path, stringify(configured));
    observe.mockReturnValueOnce({ default_branch: 'trunk' });
    expect(implementationRoute(path, 878)).toMatchObject({ base: 'trunk', branch });
    expect(observe).toHaveBeenLastCalledWith('repos/team/target');
  });
});
