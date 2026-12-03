import { recordRoleFact } from '../../src/runtime/management-facts.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate, requireWorkflowApproval, requireWorkflowSelection, saveWorkflowDecision, stopManagement, updateManagement } from '../../src/runtime/management-state.js';
import { finishQueueAssignment, recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { launchManagement } from '../../src/runtime/restart-management.js';
import { loadConfig } from '../../src/config/file.js';
import { acknowledgeManagementRolePass, readManagementBlocker, readManagementRolePass, recordManagementTaskOutcome } from '../../src/runtime/management-observation.js';
import { resumeQueueCandidates, saveQueueCandidateOnStop, retainInterruptedQueueTask } from '../../src/runtime/saved-queue-candidate.js';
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

async function verifyReconciliationResume(config: Parameters<typeof launchManagement>[0], path: string, home: string,
  key: string, assignment: Parameters<typeof saveQueueCandidateOnStop>[1], reconciliation: { retiredHead: string }) {
  await stopManagement(config, key);
  await expect(saveQueueCandidateOnStop(path, assignment, reconciliation)).resolves.toBe(true);
  writeT3WorkflowJournal(home, [{ run: { ...prior, status: 'completed', parentRunId: null }, steps: [] }], prior.runId);
  await expect(launchManagement(config, path, key, () => replacement)).resolves.toEqual(replacement);
  await expect(resumeQueueCandidates(path, replacement.runId, coordinator)).resolves.toEqual([{
    assignment: { ...assignment, run: 'replacement/issue-878' }, candidate: null, worker, progress: null, reconciliation,
  }]);
  await updateManagement(config, key, database => database.prepare('DELETE FROM workflow_queue_checkpoint').run());
  await expect(resumeQueueCandidates(path, replacement.runId, coordinator)).rejects.toThrow('has no candidate in its saved checkpoint');
}

const reconciliation = { retiredHead: candidate.head };
async function retainDelivery(config: Parameters<typeof recordWorkflowCandidate>[0], path: string, key: string,
  assignment: Parameters<typeof recordWorkflowCandidate>[2]) {
  await recordWorkflowCandidate(config, key, assignment, worker, candidate);
  await retainBatch(config, path, assignment);
  return rememberWorkflowDelivery(config, path, { assignment, candidate }, 'main', revision);
}

const terminal = {
  reason: null, report: 'PR merged and issue closed', notified: true,
  receipt: { run: prior.runId, name: 'queue-1-878-notify-delivery-outcome', threadId: coordinator.threadId },
};
const checkpoints = [reconciliation, null, { ...revision, runId: 42, delivery: false, stage: 'independent-review' }, { ...revision, runId: null, delivery: true }, { ...revision, runId: null, delivery: true, terminal }];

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
      if (progress && 'retiredHead' in progress) {
        await verifyReconciliationResume(config, path, home, key, assignment, progress);
        return;
      }
      const delivery = progress?.delivery ? await retainDelivery(config, path, key, assignment) : undefined;
      if (progress && 'terminal' in progress) await expect(saveQueueCandidateOnStop(path, assignment, progress)).resolves.toBe(false);
      await expect(retainInterruptedQueueTask(path, assignment)).resolves.toBe(false);
      await stopManagement(config, key);
      await expect(requireWorkflowSelection(config, key, assignment.issue, true)).resolves.toEqual(assignment);
      await expect(recordQueueAssignment(config, key, { ...work, issue: 879 }, approve)).rejects.toThrow('STOP is active');
      if (!delivery) await expect(saveQueueCandidateOnStop(path, assignment)).rejects.toThrow('could not save the current queue candidate');
      await recordWorkflowCandidate(config, key, assignment, worker, candidate);
      await expect(saveQueueCandidateOnStop(path, assignment, progress ?? undefined)).resolves.toBe(true);
      await updateManagement(config, key, database => database.prepare(
        'UPDATE workflow_queue_task SET checkpoint = ? WHERE run = ?').run(`resumed-candidate-${assignment.issue}`, assignment.run));
      await expect(retainInterruptedQueueTask(path, assignment)).resolves.toBe(true);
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

it('reroutes an unacknowledged blocker to the configured role when management restarts', async () => {
  await withStartupFixture(async ({ config: standalone, path, root }) => {
    const yaml = declarativeStartupYaml(standalone, { environmentId: 'fixture', ref: prior.workflow, project: 'fixture' });
    writeFileSync(path, String(yaml));
    const original = loadConfig(path);
    const key = managementKey(path);
    const recipient = original.workflow!.management!.escalations.taskBlocked;
    const nextRecipient = original.workflow!.entry!.roles[0];
    const id = 'task-878-outcome';
    const report = 'The implementer needs a confirmed READY revision.';
    await recordManagementRun(original, key, () => prior);
    const assigned = await recordQueueAssignment(original, key, { parent: prior.runId, coordinator, issue: 878, checkpoint: 'blocker-fixture' },
      () => ({ requirements: 'approved scope', external: [] }));
    await bindWorkflowImplementer(original, key, assigned!, worker);
    await recordWorkflowCandidate(original, key, assigned!, worker, candidate);
    const pending = { ...revision, runId: null, delivery: true, terminal: { ...terminal, reason: report, notified: false } };
    await expect(saveQueueCandidateOnStop(path, assigned!, pending)).resolves.toBe(false);
    await recordManagementTaskOutcome(path, assigned!, { reason: report });
    await finishQueueAssignment(original, key, assigned!);
    const ordinary = { audience: recipient, id: 'ordinary-report' };
    await recordRoleFact(original, key, prior.runId, ordinary, () => ({
      source: 'management-report', issue: 878, observedAt: '2026-12-01T00:00:00Z', report: 'Scheduled observation',
    }));
    expect(await readManagementRolePass(path, prior.runId, recipient)).toMatchObject({ fact: { id: ordinary.id } });
    await acknowledgeManagementRolePass(path, prior.runId, recipient, ordinary.id, true);
    expect(await readManagementRolePass(path, prior.runId, recipient)).toMatchObject({ fact: null });
    expect(await readManagementBlocker(path, prior.runId, recipient)).toEqual({ stopped: false, blocker: { id, issue: 878, report } });
    await stopManagement(original, key);
    expect(await readManagementBlocker(path, prior.runId, recipient)).toEqual({ stopped: true, blocker: null });

    const home = join(root, 't3');
    vi.stubEnv('T3CODE_HOME', home);
    try {
      writeT3WorkflowJournal(home, [{ run: { ...prior, status: 'completed', parentRunId: null }, steps: [] }], prior.runId);
      yaml.setIn(['workflow', 'management', 'escalations', 'taskBlocked'], nextRecipient);
      writeFileSync(path, String(yaml));
      await expect(launchManagement(loadConfig(path), path, key, () => replacement)).resolves.toEqual(replacement);
      const [restored] = await resumeQueueCandidates(path, replacement.runId, coordinator);
      expect(restored).toMatchObject({ candidate, progress: pending, released: true });
      const confirmed = { ...pending, terminal: { ...pending.terminal, notified: true } };
      await expect(saveQueueCandidateOnStop(path, restored.assignment, confirmed)).resolves.toBe(false);
      await expect(resumeQueueCandidates(path, replacement.runId, coordinator)).resolves.toEqual([]);
      await expect(acknowledgeManagementRolePass(path, prior.runId, recipient, id)).rejects.toThrow('confirmed run');
      expect(await readManagementBlocker(path, replacement.runId, recipient)).toEqual({ stopped: false, blocker: null });
      expect(await readManagementBlocker(path, replacement.runId, nextRecipient)).toEqual({ stopped: false, blocker: { id, issue: 878, report } });
      await acknowledgeManagementRolePass(path, replacement.runId, nextRecipient, id);
      expect(await readManagementBlocker(path, replacement.runId, nextRecipient)).toEqual({ stopped: false, blocker: null });
    } finally { vi.unstubAllEnvs(); }
  });
});
