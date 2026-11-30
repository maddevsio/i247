import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { notifyWorkflowEvent } from '../../src/notifications/workflow-notification.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { managementKey, recordManagementRun, stopManagement } from '../../src/runtime/management-state.js';
import { acknowledgeManagementRolePass, notifyManagementObservation, observeManagementRole, readManagementRolePass, wakeManagementRole } from '../../src/runtime/management-observation.js';
import * as commands from '../../src/runtime/cli-command.js';
import * as taskAdmission from '../../src/task/workflow-task-admission.js';
import { writeRoleFact } from '../../src/runtime/management-facts.js';
import { hostLoadSensor } from '../../src/sensors/host-load.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const run = 'managed-run';
const audience = 'supervisor';
const workflow = 'i247-management';
const revision = 'c'.repeat(40);
const selected = { audience, id: 'first' };

type Fixture = Parameters<Parameters<typeof withStartupFixture>[0]>[0];
async function setup({ config, root, path }: Fixture) {
  config.githubReadiness!.testFixture = true;
  const intervals = { supervisorWaitMs: 1000, coordinatorWaitMs: 1000 };
  config.t3 = { environmentId: 'fixture', management: { ref: workflow, params: { project: 'fixture' }, intervals } };
  config.state.factRetention = { cleanupAt: 2, acknowledgedAgeMs: 1000 };
  config.notifications = { workflowOrigin: 'https://t3.example.test', channels: { proof: {
    driver: 'telegram', events: ['observer-fact'], tokenEnv: 'I247_RETENTION_TEST_TOKEN', chatIdEnv: 'I247_RETENTION_TEST_CHAT',
  } } };
  vi.stubEnv('I247_RETENTION_TEST_TOKEN', 'synthetic-retention-token');
  vi.stubEnv('I247_RETENTION_TEST_CHAT', 'synthetic-retention-recipient');
  writeFileSync(path, stringify(config));
  vi.stubEnv('I247_WORKFLOW_CONFIG', path);
  const role = { role: audience, model: { instanceId: 'codex', model: 'fixture' } };
  vi.spyOn(taskAdmission, 'managementRoute').mockResolvedValue({
    project: 'fixture', repository: 'team/target', run, supervisor: role, coordinator: { ...role, role: 'dispatcher' }, intervals,
  });
  const signals = join(root, 'sent-signals.jsonl');
  const receipt = { run: { runId: run, workflow, status: 'waiting', parentRunId: null }, steps: [] };
  const program = [
    'const [path, receipt, , operation] = process.argv.slice(1);',
    'if (operation === "show") console.log(receipt);',
    'else require("node:fs").appendFileSync(path, "signal\\n");',
  ].join('\n');
  vi.spyOn(commands, 'cliCommand').mockReturnValue([process.execPath, '-e', program, signals, JSON.stringify(receipt)]);
  const sensor = vi.spyOn(hostLoadSensor, 'read').mockReturnValue({ load5: 5, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  await recordManagementRun(config, managementKey(path), () => ({ runId: run, workflow, status: 'waiting' }));
  const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
  const observe = (id: string) => observeManagementRole({ ...selected, id });
  const acknowledge = (id: string) => acknowledgeManagementRolePass(path, run, audience, id);
  return { db, clock, sensor, observe, acknowledge, signals };
}

function payloadBytes(db: import('node:sqlite').DatabaseSync) {
  return Number(db.prepare('SELECT sum(length(CAST(observation AS BLOB))) AS bytes FROM management_fact').get()!.bytes);
}

it('compacts expired acknowledged data at the pass boundary and fences an old observation ID', async () => {
  await withStartupFixture(async fixture => {
    const { db, clock, sensor, observe, acknowledge, signals } = await setup(fixture);
    try {
      const first = await observe('first');
      const send = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
      vi.stubGlobal('fetch', send);
      const published = await notifyManagementObservation(first, 'observer-source');
      expect(published).toMatchObject({ status: 'sent' });
      await wakeManagementRole(first);
      await acknowledge('first');
      clock.mockReturnValue(1500);
      const second = await observe('second');
      await acknowledge('second');
      await observe('unread');
      await observe('legacy');
      db.prepare("UPDATE management_fact SET acknowledged = 1 WHERE id = 'legacy'").run();
      writeRoleFact(db, run, { audience, id: 'configuration:1' }, () => ({ source: 'configuration', revision: 1, observedAt: first.observation.observedAt }));
      await acknowledge('configuration:1');
      clock.mockReturnValue(2001);
      await observe('fresh');
      await acknowledge('fresh');
      expect(db.prepare('SELECT id FROM management_fact_tombstone').all()).toEqual([]);
      for (const kind of ['assignment', 'decision', 'delivery']) protectRun(db, kind, 'other-run');
      const dependencies = protectedRows(db);
      const before = payloadBytes(db);
      clock.mockReturnValue(2600);
      await acknowledge('fresh');
      const retained = db.prepare('SELECT id FROM management_fact ORDER BY id').all().map(row => row.id);
      expect(retained).toEqual(['configuration:1', 'fresh', 'legacy', 'unread']);
      const after = payloadBytes(db);
      expect({ before, after }).toEqual({ before: 509, after: 337 });
      expect(before - after).toBe(Buffer.byteLength(JSON.stringify(first.observation)) + Buffer.byteLength(JSON.stringify(second.observation)));
      expect(protectedRows(db)).toEqual(dependencies);
      const legacyInsert = db.prepare('INSERT INTO management_fact (run, audience, id, observation) VALUES (?, ?, ?, ?)');
      expect(() => legacyInsert.run(run, audience, 'first', JSON.stringify(first.observation))).toThrow('acknowledged observation has expired');
      expect(db.prepare('SELECT id FROM management_fact_tombstone ORDER BY id').all()).toEqual([{ id: 'first' }, { id: 'second' }]);
      await expect(readManagementRolePass(fixture.path, run, audience)).resolves.toMatchObject({ fact: { id: 'unread' } });
      await acknowledge('fresh');
      const reads = sensor.mock.calls.length;
      await expect(observe('first')).rejects.toThrow('acknowledged observation has expired');
      await expect(wakeManagementRole(first)).resolves.toBe(true);
      await expect(notifyManagementObservation(first, 'replayed-source')).resolves.toEqual({ id: null, status: 'retired' });
      await expect(acknowledge('first')).resolves.toBe(true);
      await expect(notifyWorkflowEvent(fixture.config, fixture.path, {
        type: 'observer-fact', payload: { factId: first.id, audience, load5: first.observation.load5 },
      }, [run, audience, first.id], 'replayed-source')).resolves.toEqual(published);
      expect(send).toHaveBeenCalledOnce();
      expect(sensor).toHaveBeenCalledTimes(reads);
      expect(readFileSync(signals, 'utf8')).toBe('signal\n');
      expect(db.prepare('SELECT count(*) AS count FROM management_fact_tombstone').get()).toEqual({ count: 2 });
    } finally { db.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });
});

it.each(['assignment', 'decision', 'delivery', 'STOP'])('retains eligible facts for a run protected by %s', async protection => {
  await withStartupFixture(async fixture => {
    const { db, clock, observe, acknowledge } = await setup(fixture);
    try {
      await observe('first');
      await acknowledge('first');
      await observe('second');
      await acknowledge('second');
      if (protection === 'STOP') await stopManagement(fixture.config, managementKey(fixture.path));
      else protectRun(db, protection);
      db.prepare("INSERT INTO workflow_notification (id, event) VALUES ('signal', '{}')").run();
      db.prepare("INSERT INTO workflow_notification_route (id, channel, sent) VALUES ('signal', 'proof', 1)").run();
      const snapshot = protectedRows(db);
      const before = payloadBytes(db);
      clock.mockReturnValue(2600);
      await acknowledge('second');
      expect(payloadBytes(db)).toBe(before);
      expect(protectedRows(db)).toEqual(snapshot);
      expect(db.prepare('SELECT id FROM management_fact_tombstone').all()).toEqual([]);
    } finally { db.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }
  });
});

function protectRun(db: import('node:sqlite').DatabaseSync, kind: string, protectedRun = run) {
  if (kind === 'assignment') db.prepare('INSERT INTO workflow_assignment (run, issue, requirements) VALUES (?, 878, ?)').run(protectedRun, revision);
  if (kind === 'decision') db.prepare(`INSERT INTO workflow_revision_decision
    (run,purpose,head,base,tested,thread,environment,verdict,notes,publication)
    VALUES (?, 'review', ?, ?, ?, 'reviewer', 'fixture', 'approve', 'approved', 'https://github.com/team/target/pull/17#issuecomment-1')`)
    .run(protectedRun, revision, revision, revision);
  if (kind === 'delivery') db.prepare(`INSERT INTO workflow_delivery
    (run,repository,pr,head,base_ref,base,tested,completed) VALUES (?, 'team/target', 17, ?, 'main', ?, ?, 1)`)
    .run(protectedRun, revision, revision, revision);
}

function protectedRows(db: import('node:sqlite').DatabaseSync) {
  return ['workflow_assignment', 'workflow_revision_decision', 'workflow_delivery', 'workflow_notification', 'workflow_notification_route', 'management_stop']
    .map(table => db.prepare(`SELECT * FROM ${table}`).all());
}
