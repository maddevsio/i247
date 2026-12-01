import { createHash } from 'node:crypto';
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

const owner = { threadId: 'coordinator', environment: 'fixture' };
const url = 'https://github.com/team/target/issues/878';
const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
const task = nativeIssueSchema.parse({
  id: 'issue', number: 878, url, state: 'OPEN', parent: null, issueType: { id: 'task', name: 'Task' },
  blockedBy: empty, blocking: empty, subIssues: empty, issueFieldValues: empty,
});
const issue = { number: task.number, html_url: url, state: 'open', labels: [{ name: 'ready' }] };

it('refreshes the active queue scope only for the original bound worker and honors STOP', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: 'fixture', management: {
      ref: 'i247-management', exclusiveAssignmentAuthority: true, params: { project: 'fixture', taskBase: 'main' },
    } };
    config.tasks.maxActive = 1;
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
    vi.spyOn(observations, 'github').mockReturnValue({ ...issue, body });
    const requirements = createHash('sha256').update(body).digest('hex');
    await expect(recoverImplementationScope(path, assignment, worker, 'different')).rejects.toThrow('Approved requirements changed');
    await expect(recoverImplementationScope(path, assignment, { ...worker, threadId: 'foreign' }, requirements)).rejects.toThrow('assigned worker');
    const refreshed = { ...assignment, requirements };
    await expect(recoverImplementationScope(path, assignment, worker, requirements)).resolves.toEqual(refreshed);
    await expect(recoverImplementationScope(path, assignment, worker, requirements)).resolves.toEqual(refreshed);
    expect(readWorkflowTaskState(config, path, 878)).toMatchObject({ assignment: refreshed, ...worker });
    await stopManagement(config, key);
    await expect(recoverImplementationScope(path, assignment, worker, requirements)).rejects.toThrow('STOP is active');
  });
});
