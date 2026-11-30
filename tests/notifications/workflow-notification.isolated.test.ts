import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import * as channel from '../../src/notifications/notification-driver.js';
import { taskStartedTelegram } from '../../src/notifications/workflow-event.js';
import { notifyWorkflowEvent } from '../../src/notifications/workflow-notification.js';
import { notifyManagementObservation, observeManagementRole } from '../../src/runtime/management-observation.js';
import { notifySupervisorResult } from '../../src/task/workflow-task-admission.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import { hostLoadSensor } from '../../src/sensors/host-load.js';
import { bindImplementation } from '../../src/task/workflow-implementation.js';
import * as taskAdmission from '../../src/task/workflow-task-admission.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

const source = { run: 'native-observer', occurredAt: '2026-11-26T02:05:26.081Z' };
const observer = { type: 'observer-fact', payload: { factId: 'host-1', audience: 'supervisor', load5: 5.64 } } as const;
const secret = 'i247-test-credential-value';
const chat = 'i247-test-private-recipient';
const managementRun = 'native-management';
const thread = { threadId: 'authoritative-role', environment: 'fixture-environment' };

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function configure(config: FactoryConfig, path: string) {
  config.githubReadiness!.testFixture = true;
  config.t3 = { environmentId: 'fixture-environment', management: {
    ref: 'i247-management', params: { issue: 878, project: 'fixture' },
  } };
  config.notifications = { workflowOrigin: 'https://t3.example.test', channels: {
    facts: { driver: 'telegram', events: ['observer-fact'], tokenEnv: 'I247_WORKFLOW_TEST_SECRET', chatIdEnv: 'I247_WORKFLOW_TEST_CHAT' },
  } };
  writeFileSync(path, stringify(config));
  vi.stubEnv('I247_WORKFLOW_TEST_SECRET', secret);
  vi.stubEnv('I247_WORKFLOW_TEST_CHAT', chat);
  return recordManagementRun(config, managementKey(path), () => ({ runId: managementRun, workflow: 'i247-management', status: 'running' }));
}

function receipt(config: FactoryConfig) {
  const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config), { readOnly: true });
  try { return db.prepare('SELECT e.id, e.event, r.channel, r.sent FROM workflow_notification e JOIN workflow_notification_route r ON r.id = e.id ORDER BY e.id, r.channel').all(); }
  finally { db.close(); }
}

function expectSecretFree(artifacts: unknown) {
  const serialized = JSON.stringify(artifacts);
  expect(serialized).not.toContain(secret);
  expect(serialized).not.toContain(chat);
}

it('routes the typed observer fact and confirms the same identity without sending twice', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await configure(config, path);
    const network = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', network);
    const driver = vi.fn(channel.notificationChannelDriver(config, config.notifications!.channels.facts).send);
    vi.spyOn(channel, 'notificationChannelDriver').mockReturnValue({ send: driver });
    const first = await notifyWorkflowEvent(config, path, observer, ['native-management', 'supervisor', 'host-1'], source.run, source.occurredAt);
    expect(first).toMatchObject({ status: 'sent', id: expect.stringMatching(/^[a-f0-9]{64}$/) as unknown });
    const repeated = await notifyWorkflowEvent(config, path, observer, ['native-management', 'supervisor', 'host-1'], 'replayed-native-observer');
    expect(repeated).toEqual(first);
    expect(network).toHaveBeenCalledOnce();
    const [endpoint, options] = network.mock.lastCall!;
    expect(String(endpoint).includes(secret)).toBe(true);
    const body = JSON.parse(String(options?.body)) as { chat_id: string; text: string };
    expect(body).toMatchObject({ chat_id: chat, text: expect.stringContaining('Host load observed for supervisor: load5 5.64.') as unknown });
    const [saved] = receipt(config);
    expect(saved).toMatchObject({ id: first.id, sent: 1 });
    const envelope: unknown = JSON.parse(String(saved.event));
    expect(envelope).toEqual({ ...observer, id: first.id, version: 1, occurredAt: source.occurredAt,
      source: 'https://t3.example.test/workflows?env=fixture-environment&run=native-observer' });
    expect(driver).toHaveBeenCalledWith(expect.objectContaining({ event: envelope }));
    expect(body.text).toContain('run=native-observer');
    const outputs: string[] = [];
    await runCli(['briefing', '--config', path, '--role', 'dispatcher', '--format', 'json'], value => outputs.push(value));
    expectSecretFree([first, repeated, saved, ...outputs]);
  });
});

it('uses the durable sensor fact and refuses to publish a foreign or missing fact', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await configure(config, path);
    config.t3!.management!.intervals = { supervisorWaitMs: 1000, coordinatorWaitMs: 1000 };
    writeFileSync(path, stringify(config));
    vi.stubEnv('I247_WORKFLOW_CONFIG', path);
    const route = { role: 'supervisor', model: { instanceId: 'codex', model: 'model' } };
    vi.spyOn(taskAdmission, 'managementRoute').mockResolvedValue({
      project: 'fixture', repository: 'team/target', run: managementRun,
      supervisor: route, coordinator: { ...route, role: 'dispatcher' }, intervals: config.t3!.management!.intervals,
    });
    vi.spyOn(receipts, 'verifyActiveManagementRun').mockResolvedValue();
    const network = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', network);
    const sensor = vi.spyOn(hostLoadSensor, 'read').mockReturnValue({ load5: null, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
    const fact = await observeManagementRole({ audience: 'supervisor', id: 'host-2' });
    sensor.mockReturnValue({ load5: 22, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
    await expect(notifyManagementObservation({ ...fact, run: 'foreign' }, source.run)).rejects.toThrow('active observation run');
    await expect(notifyManagementObservation({ ...fact, id: 'missing' }, source.run)).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
    await expect(notifyManagementObservation(fact, source.run)).resolves.toMatchObject({ status: 'sent' });
    expect(String(network.mock.lastCall?.[1]?.body)).toContain('load5 unavailable');
    const [saved] = receipt(config);
    expect(JSON.parse(String(saved.event))).toMatchObject({ occurredAt: fact.observation.observedAt, payload: { factId: fact.id, load5: null } });
  });
});

it('routes only confirmed supervisor and task-start receipts to their configured channel', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await configure(config, path);
    config.notifications!.channels.responses = {
      driver: 'telegram', events: ['supervisor-result', 'task-started'], format: 'compact',
      tokenEnv: 'I247_WORKFLOW_TEST_SECRET', chatIdEnv: 'I247_WORKFLOW_TEST_CHAT',
    };
    config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
    config.topology.actors = { ...config.topology.actors, implementer: { placement: 'standalone' } };
    writeFileSync(path, stringify(config));
    const network = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', network);
    const assignment = await recordWorkflowAssignment(config, managementKey(path), 878, () => 'approved scope');
    const supervisor = vi.spyOn(receipts, 'verifyManagementAgentReceipt').mockRejectedValueOnce(new Error('wrong role receipt'));
    supervisor.mockResolvedValue({ outcome: 'blocked', summary: 'private chat transcript text' });
    const bind = vi.spyOn(receipts, 'readTaskAgentReceipt').mockResolvedValue({ runId: 'verified-task-child', result: { briefingRead: false } });
    await expect(notifySupervisorResult(path, managementRun, 879, thread)).rejects.toThrow('issue is not selected');
    await expect(notifySupervisorResult(path, managementRun, 878, { ...thread, environment: 'foreign' })).rejects.toThrow('admitted supervisor run and issue');
    await expect(notifySupervisorResult(path, 'unknown-run', 878, thread)).rejects.toThrow('admitted supervisor run and issue');
    await expect(notifySupervisorResult(path, managementRun, 878, thread)).rejects.toThrow('Forbidden: supervision.read');
    config.roles.dispatcher.permissions.push('supervision.read');
    writeFileSync(path, stringify(config));
    await expect(notifySupervisorResult(path, managementRun, 878, thread)).rejects.toThrow('wrong role receipt');
    await expect(bindImplementation(path, assignment, thread)).rejects.toThrow('briefing was not confirmed');
    expect(network).not.toHaveBeenCalled();
    await expect(notifySupervisorResult(path, managementRun, 878, thread)).resolves.toMatchObject({ status: 'sent' });
    bind.mockResolvedValue({ runId: 'verified-task-child', result: { briefingRead: true } });
    await expect(bindImplementation(path, assignment, thread)).resolves.toEqual(thread);
    await bindImplementation(path, assignment, thread);
    const rendered = network.mock.calls.map(([, options]) => String(options?.body));
    expect(rendered).toHaveLength(2);
    expect(rendered[0]).toContain('Supervisor result for issue #878: blocked.');
    expect(rendered[0]).not.toContain('private chat transcript text');
    const body = JSON.parse(rendered[1]) as { parse_mode: string; text: string };
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toBe('<b>Task started</b>\n<a href="https://github.com/team/target/issues/878">Task #878</a> · <a href="https://app.t3.codes/threads/fixture-environment/authoritative-role">Открыть тред исполнителя в T3</a> · <a href="https://t3.example.test/workflows?env=fixture-environment&amp;run=verified-task-child">T3 workflow run</a>');
    expect(receipt(config)).toHaveLength(2);
  });
});

it('keeps an uncertain send and never repeats the same effect or exposes the transport failure', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await configure(config, path);
    const network = vi.fn<typeof fetch>(async () => { throw new Error(secret + ' ' + chat); });
    vi.stubGlobal('fetch', network);
    const disabled = await notifyWorkflowEvent(config, path, { type: 'task-started', payload: { issue: 878, threadId: thread.threadId } }, [managementRun, '878'], managementRun);
    expect(disabled).toEqual({ id: null, status: 'disabled' });
    const send = () => notifyWorkflowEvent(config, path, observer, [managementRun, 'supervisor', 'host-3'], source.run);
    const pending = await send();
    expect(pending).toMatchObject({ status: 'unknown' });
    expect(await send()).toEqual(pending);
    expect(network).toHaveBeenCalledOnce();
    const saved = receipt(config);
    expect(saved).toMatchObject([{ id: pending.id, sent: 0 }]);
    expectSecretFree([pending, saved]);
  });
});


it('continues healthy routes after send or receipt failure without replaying either route', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await configure(config, path);
    const configured = config.notifications!.channels.facts;
    config.notifications!.channels.healthy = { ...configured, chatIdEnv: 'I247_WORKFLOW_TEST_HEALTHY' };
    config.notifications!.channels.unconfirmed = { ...configured, chatIdEnv: 'I247_WORKFLOW_TEST_UNCONFIRMED' };
    vi.stubEnv('I247_WORKFLOW_TEST_HEALTHY', 'healthy-test-route');
    vi.stubEnv('I247_WORKFLOW_TEST_UNCONFIRMED', 'unconfirmed-test-route');
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      db.exec(`CREATE TRIGGER lose_receipt BEFORE UPDATE ON workflow_notification_route
        WHEN OLD.channel = 'unconfirmed' BEGIN SELECT RAISE(ABORT, 'controlled reply recording failure'); END`);
      const network = vi.fn<typeof fetch>(async (_url, options) => {
        if (String(options?.body).includes(chat)) throw new Error(secret);
        return Response.json({ ok: true });
      });
      vi.stubGlobal('fetch', network);
      const publish = () => notifyWorkflowEvent(config, path, observer, [managementRun, 'supervisor', 'host-4'], source.run);
      const outcome = await publish();
      expect(outcome).toMatchObject({ status: 'unknown' });
      const rows = receipt(config);
      expect(rows.map(({ channel: name, sent }) => [name, sent])).toEqual([['facts', 0], ['healthy', 1], ['unconfirmed', 0]]);
      expect(new Set(rows.map(row => row.event)).size).toBe(1);
      expect(await publish()).toEqual(outcome);
      expect(network).toHaveBeenCalledTimes(3);
    } finally { db.close(); }
  });
});

async function configureTaskStart(config: FactoryConfig, path: string) {
  await configure(config, path);
  config.notifications!.channels.facts.events = ['task-started'];
  config.roles.implementer = { ...config.roles.dispatcher, permissions: ['work.submit'] };
  config.topology.actors = { ...config.topology.actors, implementer: { placement: 'standalone' } };
  writeFileSync(path, stringify(config));
  vi.spyOn(receipts, 'readTaskAgentReceipt').mockResolvedValue({ runId: 'verified-task-child', result: { briefingRead: true } });
  return recordWorkflowAssignment(config, managementKey(path), 878, () => 'approved scope');
}

it('preserves a confirmed task binding if the notification reservation cannot be written', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const assignment = await configureTaskStart(config, path);
    const network = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', network);
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      db.exec(`CREATE TRIGGER refuse_reservation BEFORE INSERT ON workflow_notification_route
        BEGIN SELECT RAISE(ABORT, 'controlled storage unavailable'); END`);
      await expect(bindImplementation(path, assignment, thread)).resolves.toEqual(thread);
      expect(db.prepare('SELECT thread FROM workflow_implementer WHERE run = ?').get(managementRun)).toEqual({ thread: thread.threadId });
      expect(db.prepare('SELECT id FROM workflow_notification').all()).toEqual([]);
      expect(network).not.toHaveBeenCalled();
    } finally { db.close(); }
  });
});


it('preserves the implementer binding and uses the confirmed thread when a configured run link is unusable', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const assignment = await configureTaskStart(config, path);
    const network = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', network);
    config.notifications!.workflowOrigin = undefined;
    const unconfirmed = { type: 'task-started', payload: { issue: 878, threadId: thread.threadId } } as const;
    await expect(notifyWorkflowEvent(config, path, unconfirmed, [managementRun, '878'], managementRun))
      .resolves.toEqual({ id: null, status: 'disabled' });
    expect(network).not.toHaveBeenCalled();
    for (const origin of [undefined, 'http://127.0.0.1:18557', 'http://localhost', 'http://[::1]', 'http://0.0.0.0', 'http://*:18557']) {
      config.notifications!.workflowOrigin = origin;
      writeFileSync(path, stringify(config));
      await expect(bindImplementation(path, assignment, thread)).resolves.toEqual(thread);
    }
    expect(network).toHaveBeenCalledOnce();
    const sent = JSON.parse(String(network.mock.calls[0][1]?.body)) as { text: string };
    expect(sent.text).toContain('https://app.t3.codes/threads/fixture-environment/authoritative-role');
    expect(sent.text).not.toContain('T3 workflow run');
    config.notifications!.workflowOrigin = 'https://t3.example.test';
    const [saved] = receipt(config);
    const event = JSON.parse(String(saved.event)) as { source: string };
    event.source = 'http://127.0.0.1:18557/workflows?run=verified-task-child';
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      db.prepare('UPDATE workflow_notification SET event = ? WHERE id = ?').run(JSON.stringify(event), String(saved.id));
    } finally { db.close(); }
    config.notifications!.channels.newRoute = config.notifications!.channels.facts;
    writeFileSync(path, stringify(config));
    await expect(bindImplementation(path, assignment, thread)).resolves.toEqual(thread);
    expect(network).toHaveBeenCalledOnce();
    expect(receipt(config)).toEqual([{ ...saved, event: JSON.stringify(event) }]);
  });
});

it('escapes task link attributes and requires the configured issue repository', () => {
  const event = {
    type: 'task-started', id: 'a'.repeat(64), version: 1, occurredAt: source.occurredAt,
    source: 'https://t3.example.test/workflows?env=one&run="two"<', payload: { issue: 878, threadId: thread.threadId },
  } as const;
  expect(taskStartedTelegram(event, 'team/target')).toContain('env=one&amp;run=&quot;two&quot;&lt;');
  for (const threadId of ['.', '..', 'worker/a?b']) {
    const text = taskStartedTelegram({ ...event, payload: { ...event.payload, environmentId: 'fixture-environment', threadId } }, 'team/target');
    if (threadId.startsWith('.')) expect(text).not.toContain('app.t3.codes');
    else expect(text).toContain('https://app.t3.codes/threads/fixture-environment/worker%2Fa%3Fb');
  }
  expect(() => taskStartedTelegram(event, undefined)).toThrow('configured GitHub repository');
});
