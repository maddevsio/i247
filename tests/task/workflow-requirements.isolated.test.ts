import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import { runVerbCommand } from '../../src/cli/verb-cli.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import { observeRequirementsChange, reconcileWorkflowRequirements, workflowReconciliationStopped } from '../../src/task/workflow-requirements.js';
import { bindWorkflowImplementer, managementKey, readWorkflowTaskState, recordManagementRun, recordWorkflowAssignment,
  recordWorkflowCandidate, requireWorkflowCandidate } from '../../src/runtime/management-state.js';
import { TaskAdmissionBlocked } from '../../src/model/verb-refusal.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const actor = { role: 'dispatcher', sessionId: 'worker' };
const worker = { threadId: actor.sessionId, environment: 'fixture' };
const issue = 878;
const candidate = { repository: 'team/target', pr: 17, head: 'a'.repeat(40) };
const revised = 'b'.repeat(64);

it('updates the bound T3 snapshot through task-reconcile and guards its prior candidate', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.roles.dispatcher.permissions.push('work.submit');
    config.t3 = { environmentId: worker.environment, management: {
      ref: 'i247-management', params: { project: 'fixture', issue },
    } };
    writeFileSync(path, stringify(config));
    expect(await reconcileWorkflowRequirements(config, path, actor, issue)).toBeNull();
    const key = managementKey(path);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    const assignment = await recordWorkflowAssignment(config, key, issue, () => 'current');
    await bindWorkflowImplementer(config, key, assignment, worker);
    await recordWorkflowCandidate(config, key, assignment, worker, candidate);
    const approve = vi.spyOn(admission, 'approvedWorkflowRequirements').mockReturnValue(revised);
    try {
      await expect(reconcileWorkflowRequirements(config, path, { ...actor, sessionId: 'another' }, issue)).rejects.toThrow('assigned T3 implementer');
      approve.mockImplementationOnce(() => { throw new TaskAdmissionBlocked('Maintainer must reapply READY'); });
      expect(observeRequirementsChange(path, assignment)).toEqual({ blocked: 'Maintainer must reapply READY' });
      expect(observeRequirementsChange(path, assignment)).toEqual({ requirements: revised });
      const output = vi.fn<(value: string) => void>();
      await runVerbCommand('task-reconcile', { config: path, project: config.id, role: actor.role, session: actor.sessionId,
        issue: String(issue), format: 'json' }, ['task-reconcile'], output);
      expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ changed: true, requirements: revised });
      const reconciled = { ...assignment, requirements: revised };
      expect(readWorkflowTaskState(config, path, issue)).toMatchObject({ assignment: reconciled, threadId: worker.threadId, candidate });
      await expect(recordWorkflowCandidate(config, key, assignment, worker, candidate)).rejects.toThrow('no longer matches');
      await expect(requireWorkflowCandidate(config, key, reconciled, candidate)).rejects.toThrow('earlier requirements');
      const fresh = { ...candidate, head: 'c'.repeat(40) };
      await expect(recordWorkflowCandidate(config, key, reconciled, worker, fresh, candidate)).resolves.toEqual(fresh);
      await expect(reconcileWorkflowRequirements(config, path, actor, issue)).resolves.toMatchObject({ changed: false });
      expect(workflowReconciliationStopped(path)).toBe(false);
      approve.mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
      expect(() => observeRequirementsChange(path, reconciled)).toThrow('GitHub unavailable');
      approve.mockImplementationOnce(() => {
        const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
        try { db.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)'); }
        finally { db.close(); }
        return revised;
      });
      expect(observeRequirementsChange(path, reconciled)).toEqual({ stopped: true });
      expect(workflowReconciliationStopped(path)).toBe(true);
      expect(observeRequirementsChange(path, reconciled)).toEqual({ stopped: true });
      await expect(reconcileWorkflowRequirements(config, path, actor, issue)).rejects.toThrow('STOP is active');
    } finally { approve.mockRestore(); }
  });
});
