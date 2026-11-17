import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { renameRoles } from '../../fixtures/role-capability-fixture.js';
import { registerBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { sense, renderSense } from '../../../src/sensors/sense.js';
import { compactDigest } from '../../../src/notifications/compact-digest.js';
import { observationSubjects } from '../../../src/sensors/thread-observation/subjects.js';

it('acquires actual task-instance metadata through configured executable, graph audience and digest', async () => {
  const setup = stateInstallation(); renameRoles(setup.config, { coordinator: 'planner', supervisor: 'observer' });
  setup.config.topology.roles.planner = { placement: 'delegate', parent: 'observer', coordinating: true };
  setup.store.initialize();
  registerBinding(setup.config, 'observer', 'parent-thread', 'controlled host receipt');
  const key = sessionBindingKey('planner', 'child-thread', 'task-751');
  registerBinding(setup.config, key, 'child-thread', 'controlled delegate receipt', {
    kind: 'delegate', role: 'planner', parentRole: 'observer', parentThreadId: 'parent-thread', task: 'task-751',
  });
  const executable = join(setup.temp.path, 'metadata.cjs');
  writeFileSync(executable, `const a=process.argv.slice(2);
if(a[0]!=='thread'||a[1]!=='show'||a[3]!=='--messages'||a[4]!=='0'||a[5]!=='--json')process.exit(2);
console.log(JSON.stringify({thread:{threadId:a[2],activeRunId:'active',latestRunId:'active',status:'running',
pendingRequestCount:7,blockedOnThreadWait:false,pendingBackgroundTasks:[],updatedAt:'2000-01-01T00:00:00Z',
providerInstanceId:'synthetic-provider',model:'synthetic-model'},messages:[]}));`);
  setup.config.scheduling = { command: [process.execPath, executable], threads: { planner: 'forbidden-global-worker' }, schedules: {}, alias: '[test]' };
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['observer', 'implementer'] }) };
  const before = setup.store.read();
  const report = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
  expect(report.sensors[0].data).toMatchObject({ audience: ['observer'], subjects: [{
    key, subjectRole: 'planner', binding: { threadId: 'child-thread', provenance: 'runtime-registered', liveness: 'unknown' },
    observation: { subject: { instance: key }, context: { usedTokens: null }, queue: { visibleQueuedCount: null,
      runtime: { pendingRuntimeRequests: 7, approvalState: 'unknown', productiveExecution: 'unknown' } } },
  }, { subjectRole: 'observer' }] });
  const digest = compactDigest(report);
  expect(digest).toContain(key);
  expect(digest).toContain('Runtime source=T3 CLI thread show');
  expect(digest).toContain('Queue visible=unknown');
  expect(digest).toContain('approvals=unknown');
  expect(digest).not.toContain('forbidden-global-worker');
  expect(renderSense(report)).toContain('liveness=unknown');
  expect(setup.store.read()).toEqual(before);
  expect((await sense(setup.config, setup.config.id, 'thread-observation', 'implementer')).sensors).toEqual([]);
  setup.store.update((state, save) => { state!.bindings.observer.status = 'stale'; save(state!); });
  expect(observationSubjects(setup.config).some(subject => subject.key === key)).toBe(false);
});

it('reports missing or unreadable task-instance receipts without using global worker pins', async () => {
  const setup = stateInstallation(); renameRoles(setup.config, { coordinator: 'planner', supervisor: 'observer' });
  setup.config.topology.roles.planner = { placement: 'delegate', parent: 'observer', coordinating: true };
  setup.config.roles.observer.permissions = [];
  setup.config.scheduling = { command: ['/not-executed'], threads: { planner: 'global-worker' }, schedules: {}, alias: '[test]' };
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: ['observer'] }) };
  const report = await sense(setup.config, setup.config.id, 'thread-observation', 'observer');
  expect(report.sensors[0].data).toMatchObject({ subjects: [], brief: expect.stringContaining('task-instance binding unavailable') });
  setup.store.initialize();
  writeFileSync(join(setup.config.state.directory!, 'state.json'), '{');
  expect(observationSubjects(setup.config)).toEqual([]);
});
