import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { acknowledgeManagementRolePass, readManagementAssignedWork, readManagementRolePass, routeManagementReport } from '../../src/runtime/management-observation.js';
import { finishQueueAssignment, recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowCandidate, requireWorkflowRework, stopManagement, updateManagement } from '../../src/runtime/management-state.js';
import { readThreadMetadata } from '../../src/sensors/thread-observation/thread-reader.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('../../src/sensors/thread-observation/thread-reader.js', () => ({ readThreadMetadata: vi.fn() }));

async function setupQueue(path: string, fixture: Parameters<typeof declarativeStartupYaml>[0]) {
  const doc = declarativeStartupYaml(fixture, { environmentId: 'fixture', ref: 'i247-management', project: 'fixture' });
  doc.setIn(['githubReadiness', 'testFixture'], true);
  doc.setIn(['tasks', 'maxActive'], 2);
  doc.setIn(['sensors', 'thread-observation'], { enabled: true });
  writeFileSync(path, String(doc));
  const config = loadConfig(path);
  const key = managementKey(path);
  const run = 'management';
  await recordManagementRun(config, key, () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
  return { config, key, run, doc };
}

const observation = (runtime: object | null) => ({ queue: { runtime }, acquisitionReason: 'Metadata unavailable' }) as Awaited<ReturnType<typeof readThreadMetadata>>;

it('detects stalled rework despite a recorded candidate and distinguishes missing evidence', async () => {
  await withStartupFixture(async ({ config: fixture, path }) => {
    const unconfigured = readFileSync(path, 'utf8');
    const { config, key, run, doc } = await setupQueue(path, fixture);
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

it('checks the sampled binding after sensing and checks the active slot again when routing', async () => {
  await withStartupFixture(async ({ config: fixture, path }) => {
    const { config, key, run } = await setupQueue(path, fixture);
    const worker = { threadId: 'worker-42', environment: 'fixture' };
    const assignment = (await recordQueueAssignment(config, key, { parent: run, issue: 42, checkpoint: 'claim', coordinator: { threadId: 'coordinator', environment: 'fixture' } },
      () => ({ requirements: 'approved', external: [] })))!;
    await bindWorkflowImplementer(config, key, assignment, worker);
    const thread = vi.mocked(readThreadMetadata);
    const blocked = observation({ activeRunId: 'turn-42', pendingRuntimeRequests: 1 });
    const read = () => readManagementAssignedWork(path, run, 'coordinator', 1);
    thread.mockImplementationOnce(async () => {
      await updateManagement(config, key, database => {
        database.prepare("UPDATE workflow_implementer SET environment = 'new-environment' WHERE run = ?").run(assignment.run);
      });
      return blocked;
    });
    await expect(read()).resolves.toMatchObject({ status: 'unavailable', issue: 42 });
    thread.mockResolvedValueOnce(blocked);
    const reading = await read();
    if (!reading || !('sample' in reading)) throw new Error('Expected a blocked assignment');
    const turn = { run, issue: 42, role: 'coordinator', sessionId: 'coordinator', id: 'current-blocker',
      action: 'escalate' as const, report: reading.reason, sample: reading.sample };
    await expectStaleTurnsToBeRefused(path, turn);
    thread.mockResolvedValueOnce(blocked);
    const receipt = await routeManagementReport(path, turn);
    expect(receipt.status).toBe('recorded');
    await acknowledgeManagementRolePass(path, run, 'supervisor', receipt.id!, true);
    thread.mockResolvedValueOnce(blocked);
    const repeated = await read();
    if (!repeated || !('sample' in repeated)) throw new Error('Expected the same blocked assignment');
    thread.mockResolvedValueOnce(blocked);
    await expect(routeManagementReport(path, {
      ...turn, id: 'next-pass', sample: repeated.sample, report: `  ${turn.report.replaceAll(' ', '  ')}  `,
    })).resolves.toEqual(receipt);
    await expect(readManagementRolePass(path, run, 'supervisor')).resolves.toMatchObject({ fact: null });
    const changedReport = 'Should the approved scope include the follow-up?';
    thread.mockResolvedValueOnce(blocked);
    const changed = await routeManagementReport(path, { ...turn, sample: repeated.sample, report: changedReport });
    expect(changed.id).not.toBe(receipt.id);
    await expect(readManagementRolePass(path, run, 'supervisor')).resolves.toMatchObject({
      fact: { id: changed.id, observation: { report: changedReport } },
    });
    await acknowledgeManagementRolePass(path, run, 'supervisor', changed.id!, true);
    thread.mockResolvedValueOnce(observation({ activeRunId: 'new-turn-42', pendingRuntimeRequests: 1 }));
    const next = await read();
    if (!next || !('sample' in next)) throw new Error('Expected the new blocked turn');
    thread.mockResolvedValueOnce(observation({ activeRunId: 'new-turn-42', pendingRuntimeRequests: 1 }));
    const nextReceipt = await routeManagementReport(path, { ...turn, sample: next.sample });
    expect(nextReceipt.id).not.toBe(receipt.id);
    thread.mockImplementationOnce(async () => {
      await finishQueueAssignment(config, key, assignment);
      return blocked;
    });
    await expect(read()).resolves.toMatchObject({ status: 'unavailable', issue: 42 });
    thread.mockResolvedValueOnce(blocked);
    await expect(routeManagementReport(path, { ...turn, id: 'stale-blocker' }))
      .rejects.toThrow('sampled assignment or implementer binding is no longer active');
    await expect(readManagementRolePass(path, run, 'supervisor')).resolves.toMatchObject({ fact: { id: nextReceipt.id } });
  });
});

async function expectStaleTurnsToBeRefused(path: string, turn: Parameters<typeof routeManagementReport>[1]) {
  const thread = vi.mocked(readThreadMetadata);
  thread.mockResolvedValueOnce(observation({ activeRunId: 'turn-42', pendingRuntimeRequests: 0 }));
  await expect(routeManagementReport(path, turn)).rejects.toThrow('no longer has a confirmed pending request');
  thread.mockResolvedValueOnce(observation({ activeRunId: 'replacement-turn-42', pendingRuntimeRequests: 1 }));
  await expect(routeManagementReport(path, turn)).rejects.toThrow('no longer has a confirmed pending request');
  await expect(readManagementRolePass(path, turn.run, 'supervisor')).resolves.toMatchObject({ fact: null });
}
