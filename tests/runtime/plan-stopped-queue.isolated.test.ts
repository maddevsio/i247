import * as githubReads from '../../src/pr/observation.js';
import { runCli } from '../../src/cli/cli.js';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { bindWorkflowImplementer, managementKey, readManagement, recordManagementRun, recordWorkflowCandidate, stopManagement, updateManagement } from '../../src/runtime/management-state.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { planStoppedQueue } from '../../src/runtime/plan-stopped-queue.js';
import { launchManagement } from '../../src/runtime/restart-management.js';
import { resumeQueueCandidates, saveQueueCandidateOnStop } from '../../src/runtime/saved-queue-candidate.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';

const parent = '1'.repeat(32);
const child = '2'.repeat(32);
const candidateHead = 'a'.repeat(40);
const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40), runId: null };
const coordinator = { threadId: 'coordinator', environment: 'fixture' };

function history(root: string, outcome = 'failed', tested = 'Local tests passed.', childStatus = 'cancelled') {
  const ciFailed = outcome === 'ci-failed';
  const ciStopped = outcome.startsWith('ci-stopped');
  const interrupted = outcome === 'briefing-failed' || ciFailed || outcome === 'ci-stopped';
  const ciResult = ciStopped ? { stopped: true } : { stopped: false, value: revision };
  const step = { status: 'completed', kind: 'step' as const, threadId: null, environmentId: null };
  writeT3WorkflowJournal(root, [
    { run: { runId: parent, workflow: 'i247-management', parentRunId: null, status: 'stopped' },
      steps: [{ ...step, name: 'run-queued-task-709/start', result: child }] },
    { run: { runId: child, workflow: 'i247-task-implementation', parentRunId: parent, status: childStatus, ...(ciStopped ? { detail: 'Implementation candidate saved for restart' } : {}) },
      steps: [
        { ...step, name: 'review-ci-0-initial', status: ciFailed ? 'failed' : step.status, result: ciFailed ? null : ciResult },
        ...(interrupted ? failedReviewSteps(step, ciFailed || outcome === 'ci-stopped') : [
          { ...step, kind: 'agent' as const, name: 'decision-review', result: { head: candidateHead, base: revision.base, tested, verdict: 'changes', notes: 'Keep this review.' } },
          { ...step, name: 'record-review', status: outcome, result: null },
        ]),
      ] },
  ], parent);
}

function failedReviewSteps(step: { status: string; threadId: null; environmentId: null }, ciFailed: boolean) {
  return ciFailed ? [] : [{ ...step, kind: 'agent', name: 'briefing-review', status: 'failed', result: null }];
}

function commitRefs(root: string) {
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init');
  return [927, 964].map(issue => {
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-m', String(issue));
    const head = git('rev-parse', 'HEAD');
    git('update-ref', `refs/i247-recovery/${parent.slice(0, 8)}/issue-${issue}`, head);
    return { issue, head };
  });
}

it('previews and recovers one paused review and two local commits without replacing their workers', async () => {
  await withStartupFixture(async ({ config: base, root, path }) => {
    writeFileSync(path, String(declarativeStartupYaml(base, { environmentId: 'fixture', ref: 'i247-management', project: 'fixture' })));
    const config = loadConfig(path);
    config.tasks.maxActive = 3;
    const key = managementKey(path);
    vi.stubEnv('T3CODE_HOME', root);
    try {
      history(root);
      const tasks = [{ issue: 709, head: candidateHead, child }, ...commitRefs(root)];
      await recordManagementRun(config, key, () => ({ runId: parent, workflow: 'i247-management', status: 'running' }));
      for (const { issue } of tasks) {
        const assignment = (await recordQueueAssignment(config, key, { parent, checkpoint: `selection-${issue}`, coordinator, issue },
          () => ({ requirements: 'approved', external: [] })))!;
        const worker = { ...coordinator, threadId: `worker-${issue}` };
        await bindWorkflowImplementer(config, key, assignment, worker);
        if (issue === 709) await recordWorkflowCandidate(config, key, assignment, worker, { repository: config.githubReadiness!.repository, pr: 972, head: candidateHead });
      }
      const manifest = { parent, tasks };
      await expect(planStoppedQueue(path, manifest)).rejects.toThrow('requires STOP');
      await stopManagement(config, key);
      await verifyRefusals(path, root, manifest);
      const preview = await planStoppedQueue(path, manifest);
      expect(preview[0]).toMatchObject({ reviewNotes: 'Keep this review.', progress: revision });
      const manifestPath = join(root, 'recovery.json');
      writeFileSync(manifestPath, JSON.stringify(manifest));
      const output: string[] = [];
      await runCli(['start', '--config', path, '--mode', 'apply-queue-recovery', '--input-file', manifestPath], text => output.push(text));
      const applied = await planStoppedQueue(path, manifest);
      expect(JSON.parse(output.join(''))).toEqual(applied);
      expect(await planStoppedQueue(path, { parent, tasks: [{ issue: 709, head: candidateHead }] }, true))
        .toMatchObject([{ issue: 709, unchanged: true }]);
      expect(applied.map(row => row.checkpoint)).toEqual(tasks.map(row => `suspended-candidate-${row.issue}`));
      await updateManagement(config, key, database => database.prepare(
        "UPDATE workflow_queue_checkpoint SET progress = '{}' WHERE run = ?").run(applied[0].run));
      await expect(planStoppedQueue(path, manifest, true)).rejects.toThrow('overwrite existing progress');
      await repairBriefingCheckpoint(config, path, root, applied[0].run);
      await launchManagement(config, path, key, () => ({ runId: 'replacement', workflow: 'i247-management', status: 'running' }));
      const restored = await resumeQueueCandidates(path, 'replacement', coordinator);
      expect(restored).toMatchObject([
        { worker: { threadId: 'worker-709' }, candidate: { pr: 972, head: candidateHead }, progress: null, replacementHead: 'd'.repeat(40) },
        { worker: { threadId: 'worker-927' }, candidate: null, recoveryHead: tasks[1].head },
        { worker: { threadId: 'worker-964' }, candidate: null, recoveryHead: tasks[2].head },
      ]);
      expect(await saveQueueCandidateOnStop(path, restored[1].assignment)).toBe(false);
      expect(await resumeQueueCandidates(path, 'replacement', coordinator)).toHaveLength(3);
      await recordWorkflowCandidate(config, key, restored[2].assignment, restored[2].worker,
        { repository: config.githubReadiness!.repository, pr: 975, head: tasks[2].head });
      expect(await resumeQueueCandidates(path, 'replacement', coordinator)).toMatchObject([
        {}, { recoveryHead: tasks[1].head }, { candidate: { pr: 975 }, progress: null },
      ]);
      await stopManagement(config, key);
      expect(await saveQueueCandidateOnStop(path, restored[1].assignment)).toBe(true);
      const readback = readManagement(config, path, database => database.prepare(
        'SELECT progress FROM workflow_queue_checkpoint WHERE run = ?').get(restored[1].assignment.run));
      expect(readback?.progress).toBe(JSON.stringify({ recoveryHead: tasks[1].head }));
    } finally { vi.unstubAllEnvs(); }
  });
});

async function verifyRefusals(path: string, root: string, manifest: { parent: string; tasks: { issue: number; head: string; child?: string }[] }) {
  await expect(planStoppedQueue(path, { parent, tasks: [manifest.tasks[0], manifest.tasks[0]] })).rejects.toThrow('appear once');
  await expect(planStoppedQueue(path, { parent, tasks: [{ ...manifest.tasks[1], head: candidateHead }] }, true)).rejects.toThrow('expected local commit');
  await expect(planStoppedQueue(path, { parent, tasks: [{ issue: 709, head: candidateHead }] }))
    .rejects.toThrow('exact candidate head and child run');
  await expect(planStoppedQueue(path, { parent, tasks: [{ ...manifest.tasks[0], child: '3'.repeat(32) }] }))
    .rejects.toThrow('did not confirm the child');
  history(root, 'completed');
  await expect(planStoppedQueue(path, manifest)).rejects.toThrow('lacks the completed review');
  history(root, 'failed', revision.tested);
  await expect(planStoppedQueue(path, manifest)).rejects.toThrow('malformed tested field');
  history(root);
}

it('requires a declarative installation, persisted state and an explicit manifest', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    const manifest = { parent, tasks: [{ issue: 709, head: candidateHead, child }] };
    await expect(planStoppedQueue(path, manifest)).rejects.toThrow('declarative review stage');
    const yaml = declarativeStartupYaml(config, { environmentId: 'fixture', ref: 'i247-management', project: 'fixture' });
    yaml.set('state', { directory: join(root, 'empty') });
    writeFileSync(path, String(yaml));
    await expect(planStoppedQueue(path, manifest)).rejects.toThrow('No saved installation state');
    await expect(runCli(['start', '--config', path, '--mode', 'plan-queue-recovery'], () => {}))
      .rejects.toThrow('Pass --config and --input-file');
  });
});

async function repairBriefingCheckpoint(config: ReturnType<typeof loadConfig>, path: string, root: string, run: string) {
  const home = join(root, 'collision-journal');
  vi.stubEnv('T3CODE_HOME', home);
  const key = managementKey(path);
  const progress = { ...revision, stage: 'review', delivery: false };
  await updateManagement(config, key, database => {
    database.prepare('UPDATE workflow_queue_task SET checkpoint = ? WHERE run = ?').run('resumed-candidate-709', run);
    database.prepare('UPDATE workflow_queue_checkpoint SET progress = ? WHERE run = ?').run(JSON.stringify(progress), run);
  });
  const manifest = { parent, tasks: [{ issue: 709, head: candidateHead, child }] };
  history(home, 'briefing-failed', undefined, 'running');
  await expect(planStoppedQueue(path, manifest)).rejects.toThrow('must be paused or cancelled');
  history(home, 'briefing-failed', undefined, 'paused');
  const writeProgress = (stage: string) => updateManagement(config, key, database => database.prepare(
    'INSERT OR REPLACE INTO workflow_queue_checkpoint (run, progress) VALUES (?, ?)').run(run, JSON.stringify({ ...progress, stage })));
  await updateManagement(config, key, database => database.prepare('DELETE FROM workflow_queue_checkpoint WHERE run = ?').run(run));
  await expect(planStoppedQueue(path, manifest)).rejects.toThrow('expected object');
  await writeProgress('implementation');
  await expect(planStoppedQueue(path, manifest)).rejects.toThrow('not at the configured review stage');
  await writeProgress('review');
  await expect(planStoppedQueue(path, manifest)).resolves.toMatchObject([{ checkpoint: 'resumed-candidate-709', progress }]);
  await expect(planStoppedQueue(path, manifest, true)).resolves.toMatchObject([{ checkpoint: 'suspended-candidate-709', progress }]);
  const ciHome = join(root, 'ci-journal');
  vi.stubEnv('T3CODE_HOME', ciHome);
  history(ciHome, 'ci-failed');
  await expect(planStoppedQueue(path, manifest)).resolves.toMatchObject([{ checkpoint: 'suspended-candidate-709', progress }]);
  await saveQueueCandidateOnStop(path, { run, issue: 709, requirements: 'approved' });
  await checkReplacementPlan(config, path, run, ciHome);
}


async function checkReplacementPlan(config: ReturnType<typeof loadConfig>, path: string, run: string, home: string) {
  const replacementHead = 'd'.repeat(40);
  const repo = { full_name: config.githubReadiness!.repository };
  const pull = vi.spyOn(githubReads, 'github').mockImplementation(endpoint => endpoint.endsWith('/pulls/972')
    ? { number: 972, state: 'open', draft: false, body: 'Closes #709', head: { ref: 'i247/issue-709', repo, sha: replacementHead }, base: { ref: 'main', repo } }
    : { default_branch: 'main' });
  const manifest = { parent, tasks: [{ issue: 709, head: candidateHead, child, replacementHead }] };
  const key = managementKey(path);
  try {
    await updateManagement(config, key, database => database.prepare('DELETE FROM workflow_queue_checkpoint WHERE run = ?').run(run));
    await expect(planStoppedQueue(path, manifest)).resolves.toMatchObject([{ progress: { replacementHead } }]);
    await expect(planStoppedQueue(path, manifest, true)).resolves.toMatchObject([{ progress: { replacementHead } }]);
    await expect(saveQueueCandidateOnStop(path, { run, issue: 709, requirements: 'approved' })).resolves.toBe(true);
    await expect(planStoppedQueue(path, manifest)).resolves.toMatchObject([{ progress: { replacementHead } }]);
    await expect(planStoppedQueue(path, { parent, tasks: [{ ...manifest.tasks[0], replacementHead: candidateHead }] })).rejects.toThrow('different head');
    await expect(planStoppedQueue(path, { parent, tasks: [{ ...manifest.tasks[0], replacementHead: 'e'.repeat(40) }] })).rejects.toThrow('already planned');
    await updateManagement(config, key, database => database.prepare('UPDATE workflow_candidate SET repository = ? WHERE run = ?').run('other/repo', run));
    await expect(planStoppedQueue(path, manifest)).rejects.toThrow('assigned repository');
    await updateManagement(config, key, database => database.prepare('UPDATE workflow_candidate SET repository = ?, head = ? WHERE run = ?').run(repo.full_name, replacementHead, run));
    await expect(saveQueueCandidateOnStop(path, { run, issue: 709, requirements: 'approved' })).resolves.toBe(true);
    await updateManagement(config, key, database => database.prepare('UPDATE workflow_candidate SET head = ? WHERE run = ?').run(candidateHead, run));
    history(home, 'ci-stopped', undefined, 'stopped');
    await expect(planStoppedQueue(path, manifest)).resolves.toMatchObject([{ progress: { replacementHead } }]);
    await expect(planStoppedQueue(path, manifest, true)).resolves.toMatchObject([{ progress: { replacementHead } }]);
    const laterHome = join(home, 'later-receipts');
    vi.stubEnv('T3CODE_HOME', laterHome);
    history(laterHome, 'ci-stopped-with-decision', undefined, 'stopped');
    await expect(planStoppedQueue(path, manifest)).rejects.toThrow('Replacement requires an interrupted review');
    vi.stubEnv('T3CODE_HOME', home);
  } finally { pull.mockRestore(); }
}

function conflictHistory(root: string) {
  const step = { status: 'completed', kind: 'step' as const, threadId: null, environmentId: null };
  writeT3WorkflowJournal(root, [
    { run: { runId: parent, workflow: 'i247-management', parentRunId: null, status: 'stopped' },
      steps: [{ ...step, name: 'run-queued-task-709/start', result: child }] },
    { run: { runId: child, workflow: 'i247-task-implementation', parentRunId: parent, status: 'stopped', detail: 'Configured decision lacks current CI evidence.' },
      steps: [{ ...step, name: 'review-ci-0-initial', result: { stopped: false,
        value: { status: 'stale', reason: 'pr_conflicts', rework: 'Resolve the PR conflict.' } } }] },
  ], parent);
}

it('reopens only an exact undelivered conflict refusal while STOP is active', async () => {
  await withStartupFixture(async ({ config: base, path, root }) => {
    const yaml = declarativeStartupYaml(base, { environmentId: 'fixture', ref: 'i247-management', project: 'fixture', taskBase: 'main' });
    yaml.setIn(['tasks', 'maxActive'], 1);
    writeFileSync(path, String(yaml));
    const config = loadConfig(path);
    const key = managementKey(path);
    const issue = 709;
    const repository = config.githubReadiness!.repository;
    const candidate = { repository, pr: 972, head: candidateHead };
    const request = { issue, head: candidateHead, child, recoverConflictRefusal: true };
    const manifest = { parent, tasks: [request] };
    const repo = { full_name: repository };
    const pull = { number: candidate.pr, state: 'open', draft: false, body: 'Closes #709',
      head: { sha: candidateHead, ref: 'i247/issue-709', repo }, base: { ref: 'main', repo } };
    vi.stubEnv('T3CODE_HOME', root);
    const github = vi.spyOn(githubReads, 'github').mockReturnValue(pull);
    try {
      await recordManagementRun(config, key, () => ({ runId: parent, workflow: 'i247-management', status: 'running' }));
      const assignment = (await recordQueueAssignment(config, key, { parent, checkpoint: 'resumed-candidate-709', coordinator, issue },
        () => ({ requirements: 'approved', external: [] })))!;
      const worker = { ...coordinator, threadId: 'original-worker' };
      await bindWorkflowImplementer(config, key, assignment, worker);
      await recordWorkflowCandidate(config, key, assignment, worker, candidate);
      await expect(planStoppedQueue(path, manifest, true)).rejects.toThrow('requires STOP');
      await stopManagement(config, key);
      yaml.setIn(['tasks', 'maxActive'], 2);
      writeFileSync(path, String(yaml));
      await expect(planStoppedQueue(path, manifest)).rejects.toThrow('tasks.maxActive: 1');
      yaml.setIn(['tasks', 'maxActive'], 1);
      writeFileSync(path, String(yaml));
      await expect(planStoppedQueue(path, manifest, true)).rejects.toThrow('finished assignment');
      await updateManagement(config, key, db => db.prepare('UPDATE workflow_queue_task SET finished = 1 WHERE run = ?').run(assignment.run));

      history(root, 'ci-stopped', undefined, 'stopped');
      await expect(planStoppedQueue(path, manifest)).rejects.toThrow('terminal conflict refusal');
      conflictHistory(root);
      await refuseDeliveredConflict(config, path, manifest, assignment.run, candidate);
      github.mockReturnValueOnce({ ...pull, state: 'closed' });
      await expect(planStoppedQueue(path, manifest, true)).rejects.toThrow('must be open');
      github.mockReturnValueOnce({ ...pull, head: { ...pull.head, sha: revision.base } });
      await expect(planStoppedQueue(path, manifest, true)).rejects.toThrow('does not match the current');
      await expect(planStoppedQueue(path, manifest)).resolves.toMatchObject([{ finished: 1, thread: worker.threadId, pr: candidate.pr }]);
      await expect(planStoppedQueue(path, manifest, true)).resolves.toMatchObject([{ finished: 0, checkpoint: 'suspended-candidate-709', progress: null }]);

      await launchManagement(config, path, key, () => ({ runId: 'replacement', workflow: 'i247-management', status: 'running' }));
      await expect(resumeQueueCandidates(path, 'replacement', coordinator)).resolves.toMatchObject([{ worker, candidate, progress: null }]);
    } finally { github.mockRestore(); vi.unstubAllEnvs(); }
  });
});




async function refuseDeliveredConflict(config: ReturnType<typeof loadConfig>, path: string, manifest: unknown,
  run: string, candidate: { repository: string; pr: number; head: string }) {
  const key = managementKey(path);
  await updateManagement(config, key, db => db.prepare(`
    INSERT INTO workflow_delivery (run, repository, pr, head, base_ref, base, tested, completed)
    VALUES (?, ?, ?, ?, 'main', ?, ?, 1)
  `).run(run, candidate.repository, candidate.pr, candidate.head, revision.base, revision.tested));
  await expect(planStoppedQueue(path, manifest, true)).rejects.toThrow('undelivered assigned PR');
  await updateManagement(config, key, db => db.prepare('DELETE FROM workflow_delivery WHERE run = ?').run(run));
}
