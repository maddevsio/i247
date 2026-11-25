import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { githubDelivery } from '../../src/delivery/github-delivery.js';
import { deliverCandidate } from '../../src/delivery/delivery.js';
import { githubExec } from '../../src/github/github-process.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { assertManagementRunning, managementKey, recordManagementRun } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { configuration, candidateSha } from '../fixtures/fixture.js';

vi.mock('../../src/github/github-process.js', async original => ({
  ...await original<typeof import('../../src/github/github-process.js')>(), githubExec: vi.fn(),
}));

it('rechecks persisted STOP after freshness and before issuing the GitHub merge', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await recordManagementRun(config, managementKey(path), () => ({
      runId: 'run', workflow: 'i247-management', status: 'running',
    }));
    const settings = {
      ...readinessForIssue(configuration().githubReadiness!, 8),
      beforeMerge: () => assertManagementRunning(config, path),
    };
    const forge = githubDelivery(settings, 17);
    forge.readiness = () => ({
      merged: false,
      head: { sha: candidateSha, ref: 'feature', repo: { full_name: settings.repository } },
      base: { ref: 'main' },
    });
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(join(config.state.directory, 'workflow.sqlite'));
    try {
      forge.freshness = () => { database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)'); };
      expect(() => assertManagementRunning(config, path)).not.toThrow();
      expect(() => deliverCandidate(settings, 17, undefined, forge)).toThrow('STOP is active for this installation');
      expect(githubExec).not.toHaveBeenCalled();
    } finally { database.close(); }
  });
});
