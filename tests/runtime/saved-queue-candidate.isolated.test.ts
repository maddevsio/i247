import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate, requireWorkflowSelection, stopManagement } from '../../src/runtime/management-state.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { launchManagement } from '../../src/runtime/restart-management.js';
import { resumeQueueCandidates, saveQueueCandidateOnStop } from '../../src/runtime/saved-queue-candidate.js';

const prior = { runId: 'prior', workflow: 'i247-management', status: 'running' };
const replacement = { ...prior, runId: 'replacement' };
const coordinator = { threadId: 'coordinator', environment: 'fixture' };
const worker = { ...coordinator, threadId: 'implementer' };
const candidate = { repository: 'team/target', pr: 17, head: 'a'.repeat(40) };

it('restores the saved candidate and worker under one replacement management run', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    config.tasks.maxActive = 2;
    config.t3 = { environmentId: coordinator.environment, management: { ref: prior.workflow, params: { project: 'fixture' } } };
    writeFileSync(path, stringify(config));
    const key = managementKey(path);
    const home = join(root, 't3');
    vi.stubEnv('T3CODE_HOME', home);
    try {
      await recordManagementRun(config, key, () => prior);
      const work = { parent: prior.runId, checkpoint: 'queue-1-select-878', coordinator, issue: 878 };
      const approve = () => ({ requirements: 'approved', external: [] });
      const assignment = (await recordQueueAssignment(config, key, work, approve))!;
      await bindWorkflowImplementer(config, key, assignment, worker);
      await stopManagement(config, key);
      await expect(requireWorkflowSelection(config, key, assignment.issue, true)).resolves.toEqual(assignment);
      await expect(recordQueueAssignment(config, key, { ...work, issue: 879 }, approve)).rejects.toThrow('STOP is active');
      await recordWorkflowCandidate(config, key, assignment, worker, candidate);
      await expect(saveQueueCandidateOnStop(path, assignment)).resolves.toBe(true);
      writeT3WorkflowJournal(home, [{
        run: { ...prior, status: 'completed', parentRunId: null }, steps: [],
      }], prior.runId);
      const start = vi.fn(() => replacement);
      await expect(launchManagement(config, path, key, start)).resolves.toEqual(replacement);
      const moved = { ...assignment, run: 'replacement/issue-878' };
      await expect(resumeQueueCandidates(path, prior.runId, coordinator)).rejects.toThrow('requires the current management run');
      await expect(resumeQueueCandidates(path, replacement.runId, { ...coordinator, environment: 'foreign' })).rejects.toThrow('another environment');
      await expect(resumeQueueCandidates(path, replacement.runId, { threadId: coordinator.threadId }))
        .resolves.toEqual([{ assignment: moved, candidate, worker }]);
      await expect(saveQueueCandidateOnStop(path, moved)).resolves.toBe(false);
      await expect(resumeQueueCandidates(path, replacement.runId, coordinator)).resolves.toEqual([]);
      expect(start).toHaveBeenCalledOnce();
    } finally { vi.unstubAllEnvs(); }
  });
});
