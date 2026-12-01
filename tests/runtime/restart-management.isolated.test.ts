import { expect, it, vi } from 'vitest';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { managementKey, stopManagement } from '../../src/runtime/management-state.js';
import { launchManagement } from '../../src/runtime/restart-management.js';
import { managementRoute } from '../../src/task/workflow-task-admission.js';
import { configureManagementCycle, withStartupFixture, type startupFixture } from '../fixtures/onboarding/startup.js';

const replacement = { runId: 'replacement', workflow: 'i247-management', status: 'running' };

async function withStoppedInstallation(action: (fixture: ReturnType<typeof startupFixture>, key: string) => Promise<void>) {
  await withStartupFixture(async fixture => {
    const key = managementKey(fixture.path);
    await stopManagement(fixture.config, key);
    await action(fixture, key);
  });
}

it.each([true, false])('checks concurrent start receipts with agreement %s', async agree => {
  await withStoppedInstallation(async ({ config, path }, key) => {
    const first = vi.fn(() => replacement);
    const second = vi.fn(() => agree ? replacement : { ...replacement, runId: 'conflicting-run' });
    const a = launchManagement(config, path, key, first);
    const b = launchManagement(config, path, key, second);
    const [active, other] = await Promise.allSettled([a, b]);
    expect(active).toEqual({ status: 'fulfilled', value: replacement });
    if (agree) expect(other).toEqual({ status: 'fulfilled', value: replacement });
    else {
      expect(other.status).toBe('rejected');
      if (other.status === 'rejected') expect(String(other.reason)).toContain('restart reservation changed');
    }
    expect(first.mock.calls).toEqual(second.mock.calls);
  });
});

it('refuses a restart if STOP is cleared by the time it reserves the launch', async () => {
  await withStoppedInstallation(async ({ config, path }, key) => {
    const start = vi.fn(() => replacement);
    const pending = launchManagement(config, path, key, start);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try { database.exec('DELETE FROM management_stop WHERE id = 1'); }
    finally { database.close(); }
    await expect(pending).rejects.toThrow('The management run changed during restart');
    expect(start).not.toHaveBeenCalled();
  });
});

it('keeps the management route waiting until the restart receipt commits', async () => {
  await withStoppedInstallation(async ({ config, path }, key) => {
    configureManagementCycle(config, path);
    let route: ReturnType<typeof managementRoute> | undefined;
    const start = () => {
      route = managementRoute(path);
      return replacement;
    };
    await expect(launchManagement(config, path, key, start)).resolves.toEqual(replacement);
    await expect(route).resolves.toMatchObject({ run: replacement.runId, intervals: { supervisorWaitMs: 1000, coordinatorWaitMs: 2000 } });
  });
});
