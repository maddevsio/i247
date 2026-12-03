import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { renameRoles } from '../../fixtures/role-capability-fixture.js';
import { registerBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { sense, renderSense } from '../../../src/sensors/sense.js';
import { compactDigest } from '../../../src/notifications/compact-digest.js';
import { threadObservationForAudience } from '../../../src/sensors/thread-observation/sensor.js';
import { observationSubjects } from '../../../src/sensors/thread-observation/subjects.js';

import { projectBoard } from '../../../src/board/board.js';

vi.mock('../../../src/board/board.js', { spy: true });

function assign(issue: number, role: string, sessionId: string) {
  vi.mocked(projectBoard).mockReturnValue({ tasks: [{ issue, assignment: { role, sessionId, active: true } }] } as ReturnType<typeof projectBoard>);
}

function registerInstance(setup: ReturnType<typeof stateInstallation>, role: string, threadId: string, task: string,
  parentRole: string, [parentSource, source]: [string, string]) {
  setup.store.initialize();
  registerBinding(setup.config, parentRole, 'parent-thread', parentSource);
  const key = sessionBindingKey(role, threadId, task);
  registerBinding(setup.config, key, threadId, source, {
    kind: 'delegate', role, parentRole, parentThreadId: 'parent-thread', task,
  });
  return key;
}

it('acquires actual task-instance metadata through configured executable, graph audience and digest', async () => {
  const setup = stateInstallation(); renameRoles(setup.config, { coordinator: 'planner', supervisor: 'observer' });
  setup.config.topology.actors = { ...setup.config.topology.actors, planner: { placement: 'delegate', parent: 'observer' } };
  const key = registerInstance(setup, 'planner', 'child-thread', '751', 'observer',
    ['controlled host receipt', 'controlled delegate receipt']);
  setup.config.roles.planner.permissions = [];
  assign(751, 'planner', 'child-thread');
  const executable = join(setup.temp.path, 'metadata.cjs');
  writeFileSync(executable, `const a=process.argv.slice(2);
if(a[0]!=='thread'||a[1]!=='show'||a[3]!=='--messages'||a[4]!=='0'||a[5]!=='--json')process.exit(2);
console.log(JSON.stringify({thread:{threadId:a[2],activeRunId:'active',latestRunId:'active',status:'running',
pendingRequestCount:7,blockedOnThreadWait:false,pendingBackgroundTasks:[],updatedAt:'2000-01-01T00:00:00Z',
providerInstanceId:'synthetic-provider',model:'synthetic-model'},messages:[]}));`);
  setup.config.scheduling = { command: [process.execPath, executable], threads: { planner: 'forbidden-global-worker' }, schedules: {}, alias: '[test]' };
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['observer', 'implementer'], threadObservation: { workerRoles: ['planner'] } }) };
  const before = setup.store.read();
  const report = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
  const observed = report.sensors[0].data as { audience: string[]; subjects: Array<Record<string, unknown>> };
  expect(observed.audience).toEqual(['observer']);
  expect(observed.subjects.find(subject => subject.key === key)).toMatchObject({
    key, subjectRole: 'planner', binding: { threadId: 'child-thread', provenance: 'runtime-registered', liveness: 'unknown' },
    observation: { subject: { instance: key }, context: { usedTokens: null }, queue: { visibleQueuedCount: null,
      runtime: { pendingRuntimeRequests: 7, approvalState: 'unknown', productiveExecution: 'unknown' } } },
  });
  expect(observed.subjects).toEqual(expect.arrayContaining([expect.objectContaining({ subjectRole: 'observer' })]));
  const digest = compactDigest(report), detailed = renderSense(report);
  expect(detailed).toContain(key);
  expect(detailed).toContain('Runtime source=T3 CLI thread show');
  expect(detailed).toContain('Queue visible=unknown');
  expect(detailed).toContain('approvals=unknown');
  expect(digest).toContain('planner: 7 pending runtime requests');
  expect(digest).toContain('observer: 7 pending runtime requests');
  expect(digest).not.toContain('Runtime source=');
  expect(digest).not.toContain('forbidden-global-worker');
  expect(renderSense(report)).toContain('liveness=unknown');
  expect(setup.store.read()).toEqual(before);
  expect((await sense(setup.config, setup.config.id, 'thread-observation', 'implementer')).sensors).toEqual([]);
  vi.mocked(projectBoard).mockImplementationOnce(() => { throw new Error('board unavailable'); });
  expect((await sense(setup.config, setup.config.id, 'thread-observation', 'observer')).sensors[0].data).toMatchObject({
    subjects: [{ subjectRole: 'observer' }],
  });
  setup.store.update((state, save) => { state!.bindings.observer.status = 'stale'; save(state!); });
  expect((await sense(setup.config, setup.config.id, 'thread-observation', 'observer')).sensors[0].data).toMatchObject({
    subjects: [{ subjectRole: 'observer' }],
  });
});

it('reports missing or unreadable task-instance receipts without using global worker pins', async () => {
  const setup = stateInstallation(); renameRoles(setup.config, { coordinator: 'planner', supervisor: 'observer' });
  setup.config.topology.actors = { ...setup.config.topology.actors, planner: { placement: 'delegate', parent: 'observer' } };
  setup.config.roles.observer.permissions = [];
  setup.config.scheduling = { command: ['/not-executed'], threads: { planner: 'global-worker' }, schedules: {}, alias: '[test]' };
  expect(observationSubjects(setup.config)).toEqual([]);
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ threadObservation: { workerRoles: ['planner'] } }) };
  expect(observationSubjects(setup.config)).toEqual([]);
  setup.config.sensors['thread-observation'].audience = ['observer'];
  const report = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
  expect(report.sensors[0].data).toMatchObject({ subjects: [{ subjectRole: 'observer', status: 'unknown', binding: { threadId: null } }] });
  setup.store.initialize();
  writeFileSync(join(setup.config.state.directory!, 'state.json'), '{');
  expect(observationSubjects(setup.config)).toMatchObject([{ role: 'observer', binding: { stateStatus: asymmetric.stringContaining('unavailable') } }]);
});

it('selects opt-in worker task instances and shows current queue facts only to the actual parent, including ordinary workers', async () => {
  const setup = stateInstallation(); renameRoles(setup.config, { coordinator: 'planner', supervisor: 'observer', implementer: 'builder' });
  const key = registerInstance(setup, 'builder', 'worker-thread', '42', 'planner', ['host receipt', 'host task receipt']);
  assign(42, 'builder', 'worker-thread');
  const cli = join(setup.temp.path, 'worker.cjs');
  writeFileSync(cli, `console.log(JSON.stringify({thread:{threadId:process.argv[4],activeRunId:null,status:'waiting',
pendingRequestCount:1,blockedOnThreadWait:false,pendingBackgroundTasks:[]}}));`);
  setup.config.scheduling = { command: [process.execPath, cli], threads: {}, schedules: {}, alias: '[test]' };
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['planner', 'observer'],
    threadObservation: { workerRoles: ['builder', 'missing', 'observer'], freshnessMs: 10000, contextSourcePath: '/configured/source' } }) };
  const alternate = sessionBindingKey('builder', 'wrong-key-thread', '42');
  setup.store.update((state, save) => {
    state!.bindings[alternate] = { ...state!.bindings[key] };
    save(state!);
  });
  expect(observationSubjects(setup.config).map(subject => subject.key)).not.toContain(alternate);
  const read = async (role?: string) => (await sense(setup.config, setup.config.id, 'thread-observation', role)).sensors[0].data as unknown as { subjects: Array<{ key: string }> };
  const parentView = await read('planner');
  expect(parentView.subjects.some(subject => subject.key === key)).toBe(true);
  const workerOnly = { ...parentView, subjects: parentView.subjects.filter(subject => subject.key === key) };
  expect(threadObservationForAudience(workerOnly, 'observer')).toMatchObject({ subjects: [], brief: asymmetric.stringContaining('no actionable') });
  expect((await read('observer')).subjects.some(subject => subject.key === key)).toBe(false);
  expect((await read()).subjects.some(subject => subject.key === key)).toBe(false);
  writeFileSync(cli, `console.log(JSON.stringify({thread:{threadId:process.argv[4],activeRunId:null,status:'completed',
pendingRequestCount:0,blockedOnThreadWait:false,pendingBackgroundTasks:[]}}));`);
  expect((await read('planner')).subjects.find(subject => subject.key === key)).toMatchObject({
    issue: 42, actionable: false, observation: { queue: { runtime: { pendingRuntimeRequests: 0 } } },
  });
  expect((await read('observer')).subjects.some(subject => subject.key === key)).toBe(false);
  writeFileSync(cli, 'console.log(JSON.stringify({ thread: { threadId: process.argv[4] } }));');
  expect((await read('planner')).subjects.find(subject => subject.key === key)).toMatchObject({
    issue: 42, actionable: false, observation: { queue: { queuedCount: null, runtime: null } },
  });
});

it('resolves the current management receipts through sense without standalone bindings', async () => {
  const { declarativeStartupYaml, withStartupFixture } = await import('../../fixtures/onboarding/startup.js');
  const { loadConfig } = await import('../../../src/config/file.js');
  const { managementKey, recordManagementRun } = await import('../../../src/runtime/management-state.js');
  const { mkdirSync } = await import('node:fs');
  const queue = vi.spyOn(await import('../../../src/runtime/t3-observe.js'), 'observeT3Queue').mockRejectedValue(new Error('queue unavailable'));
  await withStartupFixture(async ({ config: initial, path, root }) => {
    writeFileSync(path, declarativeStartupYaml(initial).toString());
    const config = loadConfig(path);
    config.topology.actors = { ...config.topology.actors, owner: { placement: 'standalone' } };
    config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['supervisor', 'coordinator', 'owner'] }) };
    const home = join(root, 'host');
    vi.stubEnv('T3CODE_HOME', home);
    mkdirSync(join(home, 'userdata'), { recursive: true });
    writeFileSync(join(home, 't3'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    vi.stubEnv('PATH', home);
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(join(home, 'userdata', 'statev2.sqlite'));
    try {
      db.exec(`
        CREATE TABLE workflow_runs(run_id, workflow, parent_run_id, status, detail, engine_pruned_at);
        CREATE TABLE workflow_steps(run_id, name, kind, status, thread_id, environment_id, result_json);
        INSERT INTO workflow_runs VALUES ('managed', 'i247-management', NULL, 'running', NULL, NULL);
        INSERT INTO workflow_steps VALUES
          ('managed', 'supervisor-briefing', 'agent', 'completed', 'sup-thread', NULL, 'null'),
          ('managed', 'coordinator-briefing', 'agent', 'completed', 'crd-thread', NULL, 'null'),
          ('old', 'coordinator-briefing', 'agent', 'completed', 'old-thread', NULL, 'null');
      `);
      const result = () => sense(config, config.id, 'thread-observation', 'coordinator');
      const unresolved = { subjects: [
        { subjectRole: 'supervisor', binding: { threadId: null } },
        { subjectRole: 'coordinator', binding: { threadId: null } },
        { subjectRole: 'owner' },
      ] };
      expect((await result()).sensors[0].data).toMatchObject(unresolved);
      config.sensors['thread-observation'].audience = ['supervisor', 'coordinator'];
      await recordManagementRun(config, managementKey(path), () => ({ runId: 'managed', workflow: 'i247-management', status: 'running' }));

      expect((await result()).sensors[0].data).toMatchObject({ subjects: [
        { subjectRole: 'supervisor', binding: { threadId: 'sup-thread' } },
        { subjectRole: 'coordinator', binding: { threadId: 'crd-thread' } },
      ] });
      db.exec("DELETE FROM workflow_steps WHERE run_id = 'managed' AND name = 'coordinator-briefing'");
      expect((await result()).sensors[0].data).toMatchObject({ subjects: [
        { binding: { threadId: 'sup-thread' } }, { binding: { threadId: null } },
      ] });
      db.exec('DROP TABLE workflow_steps');
      const observation = config.sensors['thread-observation'];
      observation.audience = ['owner'];
      const journal = vi.spyOn(await import('../../../src/runtime/t3-workflow-steps.js'), 'readT3WorkflowSteps');
      try {
        expect(observationSubjects(config)).toMatchObject([{ role: 'owner' }]);
        expect(journal).not.toHaveBeenCalled();
      } finally { journal.mockRestore(); }
      observation.audience = ['supervisor', 'coordinator', 'owner'];
      expect((await result()).sensors[0].data).toMatchObject(unresolved);
    } finally { db.close(); vi.unstubAllEnvs(); queue.mockRestore(); }
  });
});
