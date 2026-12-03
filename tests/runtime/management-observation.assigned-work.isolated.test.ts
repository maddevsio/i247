import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { readManagementAssignedWork } from '../../src/runtime/management-observation.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { managementKey, recordManagementRun, recordWorkflowCandidate, requireWorkflowRework, stopManagement, updateManagement } from '../../src/runtime/management-state.js';
import { readThreadMetadata } from '../../src/sensors/thread-observation/thread-reader.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('../../src/sensors/thread-observation/thread-reader.js', () => ({ readThreadMetadata: vi.fn() }));

it('detects stalled rework despite a recorded candidate and distinguishes missing evidence', async () => {
  await withStartupFixture(async ({ config: fixture, path }) => {
    const unconfigured = readFileSync(path, 'utf8');
    const doc = declarativeStartupYaml(fixture, { environmentId: 'fixture', ref: 'i247-management', project: 'fixture' });
    doc.setIn(['tasks', 'maxActive'], 2);
    doc.setIn(['sensors', 'thread-observation'], { enabled: true });
    writeFileSync(path, String(doc));
    const config = loadConfig(path);
    const key = managementKey(path);
    const run = 'management';
    await recordManagementRun(config, key, () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
    const read = (pass: number, role = 'coordinator', parent = run) => readManagementAssignedWork(path, parent, role, pass);
    const thread = vi.mocked(readThreadMetadata);
    expect(await read(1, 'supervisor')).toBeNull();
    expect(await read(1, 'coordinator', 'old-run')).toMatchObject({ status: 'unavailable' });
    expect(await read(1)).toMatchObject({ status: 'observed', issue: null });
    for (const issue of [42, 43]) {
      await recordQueueAssignment(config, key, { parent: run, issue, checkpoint: `claim-${issue}`, coordinator: {
        threadId: 'coordinator', environment: 'fixture',
      } }, () => ({ requirements: 'approved', external: [] }));
    }
    expect(await read(1)).toMatchObject({ status: 'unavailable', issue: 42 });
    await updateManagement(config, key, database => {
      const bind = database.prepare('INSERT INTO workflow_implementer (run, thread, environment) VALUES (?, ?, ?)');
      bind.run('management/issue-42', 'worker-42', 'fixture');
      bind.run('management/issue-43', 'worker-43', 'fixture');
    });
    const assignment = { run: 'management/issue-42', issue: 42, requirements: 'approved' };
    const worker = { threadId: 'worker-42', environment: 'fixture' };
    const candidate = { repository: 'team/target', pr: 7, head: 'a'.repeat(40) };
    await recordWorkflowCandidate(config, key, assignment, worker, candidate);
    await requireWorkflowRework(config, key, assignment, candidate, worker);
    const observation = (runtime: object | null) => ({ queue: { runtime }, acquisitionReason: 'Metadata unavailable' }) as Awaited<ReturnType<typeof readThreadMetadata>>;
    thread.mockResolvedValueOnce(observation({ activeRunId: 'rework-turn-42', pendingRuntimeRequests: 1 }));
    const blocked = await read(1);
    expect(blocked).toMatchObject({ status: 'blocked', issue: 42 });
    expect(blocked && 'next' in blocked && blocked.next).toContain('assigned implementer');
    thread.mockResolvedValueOnce(observation(null));
    expect(await read(2)).toMatchObject({ status: 'unavailable', issue: 43, reason: 'Metadata unavailable' });
    doc.setIn(['sensors', 'thread-observation'], { enabled: true, timeout: '2s', threadObservation: { freshness: '5m' } });
    writeFileSync(path, String(doc));
    thread.mockResolvedValueOnce(observation({ activeRunId: 'turn-42', pendingRuntimeRequests: 0 }));
    expect(await read(3)).toMatchObject({ status: 'observed', issue: 42 });
    thread.mockResolvedValueOnce(observation({ activeRunId: null, pendingRuntimeRequests: 1 }));
    expect(await read(4)).toMatchObject({ status: 'observed', issue: 43 });
    const [command, , clock, freshness, , timeout] = thread.mock.calls[2];
    expect(clock()).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect({ command, freshness, timeout }).toEqual({ command: 't3', freshness: 300_000, timeout: 2_000 });
    expect(thread.mock.calls.map(([, subject]) => subject.threadId)).toEqual(['worker-42', 'worker-43', 'worker-42', 'worker-43']);
    doc.setIn(['sensors', 'thread-observation'], { enabled: false });
    writeFileSync(path, String(doc));
    expect(await read(1)).toMatchObject({ status: 'unavailable', issue: 42, reason: 'Thread observation is disabled' });
    await stopManagement(config, key);
    expect(await read(1)).toMatchObject({ status: 'unavailable' });
    writeFileSync(path, unconfigured);
    expect(await read(1)).toBeNull();
  });
});
