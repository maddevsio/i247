import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate, requireWorkflowApproval, requireWorkflowSelection, saveWorkflowDecision, stopManagement } from '../../src/runtime/management-state.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { launchManagement } from '../../src/runtime/restart-management.js';
import { resumeQueueCandidates, saveQueueCandidateOnStop } from '../../src/runtime/saved-queue-candidate.js';
import { batchReady, readBatchPlan, registerBatchReady, saveBatchPlan } from '../../src/delivery/workflow-batch-state.js';
import { pendingWorkflowDelivery, rememberWorkflowDelivery } from '../../src/delivery/workflow-delivery-state.js';

const prior = { runId: 'prior', workflow: 'i247-management', status: 'running' };
const replacement = { ...prior, runId: 'replacement' };
const coordinator = { threadId: 'coordinator', environment: 'fixture' };
const worker = { ...coordinator, threadId: 'implementer' };
const candidate = { repository: 'team/target', pr: 17, head: 'a'.repeat(40) };
const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
const review = { revision, purpose: 'review' as const, thread: { ...coordinator, threadId: 'reviewer' }, verdict: 'approve', notes: 'Checked.' };
const completedMember = {
  assignment: { run: 'prior/issue-877', issue: 877, requirements: 'approved' },
  candidate: { ...candidate, pr: 16 }, approval: revision,
};
const publication = 'https://github.com/team/target/pull/17#issuecomment-1';

async function retainBatch(config: Parameters<typeof registerBatchReady>[0], path: string, assignment: Parameters<typeof registerBatchReady>[2]['assignment']) {
  const selected = { assignment, candidate, approval: revision };
  await registerBatchReady(config, path, selected);
  await saveBatchPlan(config, path, prior.runId, {
    batch: {
      base: revision.base, ref: 'refs/heads/i247/batch/test', merge: revision.tested,
      members: [{
        issue: completedMember.assignment.issue, pr: completedMember.candidate.pr, priority: 0, at: '',
        sha: candidate.head, head: candidate.head, merge: revision.base, baseRef: 'main',
      }, {
        issue: assignment.issue, pr: candidate.pr, priority: 0, at: '', sha: candidate.head,
        head: candidate.head, merge: revision.tested, baseRef: 'main',
      }],
    },
    selected: [completedMember, selected],
  });
}

const checkpoints = [null, { ...revision, runId: 42, delivery: false }, { ...revision, runId: null, delivery: true }];

it.each(checkpoints)('restores candidate, worker and checkpoint %j under one replacement management run', async progress => {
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
      let delivery;
      if (progress?.delivery) {
        await recordWorkflowCandidate(config, key, assignment, worker, candidate);
        await retainBatch(config, path, assignment);
        delivery = await rememberWorkflowDelivery(config, path, { assignment, candidate }, 'main', revision);
      }
      await stopManagement(config, key);
      await expect(requireWorkflowSelection(config, key, assignment.issue, true)).resolves.toEqual(assignment);
      await expect(recordQueueAssignment(config, key, { ...work, issue: 879 }, approve)).rejects.toThrow('STOP is active');
      if (!delivery) await expect(saveQueueCandidateOnStop(path, assignment)).rejects.toThrow('could not save the current queue candidate');
      await recordWorkflowCandidate(config, key, assignment, worker, candidate);
      await expect(saveQueueCandidateOnStop(path, assignment, progress ?? undefined)).resolves.toBe(true);
      await saveWorkflowDecision(config, key, assignment, candidate, review, publication, 'review', true);
      writeT3WorkflowJournal(home, [{
        run: { ...prior, status: 'completed', parentRunId: null }, steps: [],
      }], prior.runId);
      const start = vi.fn(() => replacement);
      await expect(launchManagement(config, path, key, start)).resolves.toEqual(replacement);
      const moved = { ...assignment, run: 'replacement/issue-878' };
      await expect(resumeQueueCandidates(path, prior.runId, coordinator)).rejects.toThrow('requires the current management run');
      await expect(resumeQueueCandidates(path, replacement.runId, { ...coordinator, environment: 'foreign' })).rejects.toThrow('another environment');
      await expect(resumeQueueCandidates(path, replacement.runId, { threadId: coordinator.threadId }))
        .resolves.toEqual([{ assignment: moved, candidate, worker, progress }]);
      await expect(requireWorkflowApproval(config, key, moved, candidate, 'review', 'approve', revision))
        .resolves.toMatchObject({ publication, originRun: assignment.run });
      expect(pendingWorkflowDelivery(config, path, { assignment: moved, candidate })).toEqual(delivery ?? null);
      if (progress?.delivery) {
        const selected = { assignment: moved, candidate, approval: revision };
        expect(batchReady(config, path, replacement.runId)).toEqual([selected]);
        expect(readBatchPlan(config, path, prior.runId)).toBeNull();
        expect(readBatchPlan(config, path, replacement.runId)).toMatchObject({ selected: [completedMember, selected] });
      }
      await expect(saveQueueCandidateOnStop(path, moved)).resolves.toBe(false);
      await expect(resumeQueueCandidates(path, replacement.runId, coordinator)).resolves.toEqual([]);
      expect(start).toHaveBeenCalledOnce();
    } finally { vi.unstubAllEnvs(); }
  });
});

it('retains an interrupted requirements handoff before the first PR', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    config.tasks.maxActive = 1;
    config.t3 = { environmentId: coordinator.environment, management: { ref: prior.workflow, params: { project: 'fixture' } } };
    writeFileSync(path, stringify(config));
    const key = managementKey(path);
    const home = join(root, 't3');
    vi.stubEnv('T3CODE_HOME', home);
    try {
      await recordManagementRun(config, key, () => prior);
      const assignment = (await recordQueueAssignment(config, key, {
        parent: prior.runId, checkpoint: 'queue-1-select-878', coordinator, issue: 878,
      }, () => ({ requirements: 'approved', external: [] })))!;
      await bindWorkflowImplementer(config, key, assignment, worker);
      await stopManagement(config, key);
      const reconciliation = { retiredHead: candidate.head };
      await expect(saveQueueCandidateOnStop(path, assignment, reconciliation)).resolves.toBe(true);
      writeT3WorkflowJournal(home, [{ run: { ...prior, status: 'completed', parentRunId: null }, steps: [] }], prior.runId);
      await expect(launchManagement(config, path, key, () => replacement)).resolves.toEqual(replacement);
      await expect(resumeQueueCandidates(path, replacement.runId, coordinator)).resolves.toEqual([{
        assignment: { ...assignment, run: 'replacement/issue-878' }, candidate: null, worker, progress: null, reconciliation,
      }]);
    } finally { vi.unstubAllEnvs(); }
  });
});
