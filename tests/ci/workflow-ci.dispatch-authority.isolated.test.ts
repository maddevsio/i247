import { afterEach, expect, it, vi } from 'vitest';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import * as contract from '../../src/ci/ci-dispatch-contract.js';
import * as transport from '../../src/github/github-process.js';
import { bindWorkflowDispatchWriter } from '../../src/task/writer-release.js';
import { managementKey, recordManagementRun } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { mockVerifiedDecisionRuntime } from '../fixtures/onboarding/workflow-decisions.js';
import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';
import { join } from 'node:path';

vi.mock('node:fs', { spy: true });
vi.mock('node:child_process', { spy: true });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const parent = {
  run: { runId: 'parent', workflow: 'i247-management', parentRunId: null, status: 'waiting' },
  steps: [{ name: 'run-queued-task-878/start', kind: 'step', status: 'completed', result: 'child', threadId: null, environmentId: null }],
};
const child = { run: { runId: 'child', workflow: 'i247-task-implementation', parentRunId: 'parent', status: 'running' }, steps: [] };
const task = 'parent/issue-878';
const missing = { ...nativeCiEvidence(), status: 'no-run' as const, run: null };

it.each([
  ['retired', 'SELECT 1', 'did not confirm an active workflow run'],
  ['replaced', 'SELECT 1', 'active T3 task changed'],
  ['pin', "UPDATE workflow_runtime_pin SET sha = 'wrong'", 'pinned to the confirmed run'],
  ['STOP', 'INSERT INTO management_stop (id, stopped) VALUES (1, 1)', 'STOP is active'],
])('blocks dispatch when %s changes after admission while allowing safe deduplication', async (change, sql, error) => {
  await withStartupFixture(async ({ config, path, root }) => {
    const source = process.cwd();
    await mockVerifiedDecisionRuntime(source, join(source, '.verified-runtime.json'), candidateSha);
    config.githubReadiness!.testFixture = false;
    config.ci.precedence = 'never';
    await recordManagementRun(config, managementKey(path), () => parent.run, { source, sha: candidateSha });
    vi.stubEnv('T3CODE_HOME', root);
    vi.stubEnv('XDG_CACHE_HOME', root);
    writeT3WorkflowJournal(root, [parent, child], 'unused');
    const guard = bindWorkflowDispatchWriter(config, path, task);
    vi.spyOn(contract, 'dispatchContractGuidance').mockReturnValue(null);
    const write = vi.spyOn(transport, 'githubExec').mockReturnValue('');
    const dispatch = (duringAdmission?: () => void) => dispatchCi(config, config.id, 17, candidateSha, 'feature', missing, 'ordinary', undefined, duringAdmission, guard);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      expect(() => dispatch(() => {
        database.exec(sql);
        if (change === 'retired') writeT3WorkflowJournal(root, [{ ...child, run: { ...child.run, retired: true } }], 'unused');
        if (change !== 'replaced') return;
        const changedParent = { ...parent, steps: [{ ...parent.steps[0], result: 'replacement' }] };
        writeT3WorkflowJournal(root, [changedParent, { ...child, run: { ...child.run, runId: 'replacement' } }], 'unused');
      })).toThrow(error);
      expect(write).not.toHaveBeenCalled();
      database.prepare('UPDATE workflow_runtime_pin SET sha = ?').run(candidateSha);
      database.exec('DELETE FROM management_stop');
      writeT3WorkflowJournal(root, [parent, child], 'unused');
      dispatch();
      dispatch();
      expect(write).toHaveBeenCalledOnce();
    } finally { database.close(); }
  });
});
