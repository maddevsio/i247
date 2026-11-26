import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate, requireWorkflowApproval, requireWorkflowCandidate, saveWorkflowDecision } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const receipt = (runId: string) => ({ runId, workflow: 'i247-management', status: 'running' });

it('refuses an in-flight admission when restored state contains a different run', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const backup = temporaryDirectory('workflow-restored-');
    const key = managementKey(path);
    try {
      await recordManagementRun(config, key, () => receipt('original'));
      const restored = { ...config, state: { ...config.state, directory: backup.path } };
      await recordManagementRun(restored, key, () => receipt('restored'));
      await expect(recordWorkflowAssignment(config, key, 878, () => {
        copyFileSync(join(backup.path, 'workflow.sqlite'), join(config.state.directory, 'workflow.sqlite'));
        return 'scope';
      })).rejects.toThrow('management run changed during admission');
    } finally { backup.remove(); }
  });
});

it('ties decisions to the exact assignment and rejects a different publication for the same decision', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const key = managementKey(path);
    await recordManagementRun(config, key, () => receipt('current'));
    const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
    const worker = { threadId: 'worker', environment: 'fixture' };
    await bindWorkflowImplementer(config, key, assignment, worker);
    const candidate = await recordWorkflowCandidate(config, key, assignment, worker, { repository: 'team/target', pr: 17, head: 'a'.repeat(40) });
    for (const stale of [{ run: 'old' }, { issue: 879 }, { requirements: 'edited' }]) {
      await expect(requireWorkflowCandidate(config, key, { ...assignment, ...stale }, candidate)).rejects.toThrow('assignment no longer matches');
    }
    const revision = { base: 'b'.repeat(40), tested: 'c'.repeat(40) };
    const decision = { revision, purpose: 'review' as const, thread: { ...worker, threadId: 'reviewer' }, verdict: 'approve', notes: 'Checked.' };
    const publication = 'https://github.com/team/target/pull/17#issuecomment-1';
    await saveWorkflowDecision(config, key, assignment, candidate, decision, publication);
    await saveWorkflowDecision(config, key, assignment, candidate, decision, publication);
    await expect(saveWorkflowDecision(config, key, assignment, candidate, decision, publication + '2')).rejects.toThrow('different decision');
    await expect(requireWorkflowApproval(config, key, assignment, candidate, 'review', 'approve', revision)).resolves.toMatchObject({ publication });
  });
});
