import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate, requireWorkflowApproval, requireWorkflowCandidate, saveWorkflowDecision, stopManagement } from '../../src/runtime/management-state.js';
import { managementRoute } from '../../src/task/workflow-task-admission.js';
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

it('preserves the exact assignment and rejects conflicting decision publications', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const key = managementKey(path);
    await recordManagementRun(config, key, () => receipt('current'));
    const assignment = await recordWorkflowAssignment(config, key, 878, () => 'scope');
    await expect(recordWorkflowAssignment(config, key, 879, () => assignment.requirements)).rejects.toThrow('assigned issue or its approved requirements changed');
    await expect(recordWorkflowAssignment(config, key, 878, () => 'different scope')).rejects.toThrow('assigned issue or its approved requirements changed');
    await expect(recordWorkflowAssignment(config, key, 878, () => assignment.requirements)).resolves.toEqual(assignment);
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

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(complete => { resolve = complete; });
  return { promise, resolve };
}

it('refuses STOP set while the launch receipt is pending', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture', issue: 878 } } };
    config.roles.dispatcher.permissions.push('supervision.read', 'task.assign');
    writeFileSync(path, stringify(config));
    const result = expect(managementRoute(path)).rejects.toThrow('STOP is active');
    await stopManagement(config, managementKey(path));
    await result;
  });
});

it('reconciles concurrent stable-key launches and records a late receipt without overriding STOP', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const key = managementKey(path);
    const launched = deferred<void>();
    const response = deferred<ReturnType<typeof receipt>>();
    const first = recordManagementRun(config, key, () => {
      launched.resolve();
      return response.promise;
    });
    await launched.promise;
    const secondLaunched = deferred<void>();
    const second = recordManagementRun(config, key, () => {
      secondLaunched.resolve();
      return response.promise;
    });
    await secondLaunched.promise;

    const { currentManagementRun, stopManagement, recordedManagementRun, updateManagement } = await import('../../src/runtime/management-state.js');
    const checked = Promise.all([first, second].map(launch => expect(launch).rejects.toThrow('T3 launch receipt was retained')));
    await stopManagement(config, key);
    response.resolve(receipt('same'));
    await checked;
    await expect(currentManagementRun(config, key)).rejects.toThrow('STOP is active');
    expect(await updateManagement(config, key, db => recordedManagementRun(db, key))).toBe('same');
  });
});

it('reconciles an uncertain launch only from the reserved runtime and leaves confirmed pins intact', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const key = managementKey(path);
    const pin = { source: '/runtime/release-original', sha: 'a'.repeat(40) };
    const newRuntime = { source: '/runtime/release-updated', sha: 'b'.repeat(40) };
    const native = receipt('already-started');
    const launch = vi.fn(() => native);
    await expect(recordManagementRun(config, key, () => {
      throw new Error('native launch response lost');
    }, pin)).rejects.toThrow('response lost');
    for (const conflicting of [undefined, newRuntime, { ...pin, sha: newRuntime.sha }]) {
      await expect(recordManagementRun(config, key, launch, conflicting)).rejects.toThrow('original verified runtime');
    }
    expect(launch).not.toHaveBeenCalled();
    await expect(recordManagementRun(config, key, launch, pin)).resolves.toEqual(native);
    await expect(recordManagementRun(config, key, launch, newRuntime)).resolves.toEqual(native);
    await expect(recordManagementRun(config, key, () => receipt('foreign'), pin)).rejects.toThrow('different run');
  });
});
