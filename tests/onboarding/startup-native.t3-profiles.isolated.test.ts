import { mockRepositoryEvidence } from '../fixtures/onboarding/startup-github.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { configure, caller, fixture, invoke, prompt, startupFromHello, updateStartupConfig } from '../fixtures/onboarding/startup-native.js';
import { chunk, exitSuccess, frame, native, reply, send } from '../fixtures/runtime/t3-transport.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';
import { readEffectiveT3Profile } from '../../src/ade/t3/profile-readback.js';
import { readT3ProviderUsage } from '../../src/ade/t3/provider-usage.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { setOwnerStop } from '../../src/state/resume.js';
import { loadConfig } from '../../src/config/file.js';
import { delegateStart } from '../../src/task/delegate-start.js';
import * as t3Thread from '../../src/ade/t3/thread.js';

const model = 'claude-opus-5-6';
const profile = { provider: 'claude', model, effort: 'medium' };
const modelSelection = { instanceId: 'team-a', model };
const medium = [{ id: 'effort', value: 'medium' }];
const delegateProfile = { provider: 'codex', model: 'gpt-6.3-astra', effort: 'medium', options: { serviceTier: 'default' } };
const roles = {
  supervisor: { placement: 'standalone' }, coordinator: { placement: 'standalone' },
  implementer: { placement: 'delegate', parent: 'coordinator' }, reviewer: { placement: 'delegate', parent: 'coordinator' },
} as const;

function register(role: 'supervisor' | 'coordinator') {
  registerBinding(loadConfig(fixture.path), role, role + '-thread', 'Controlled T3 role binding');
}

function snapshot(id: string, options: unknown) {
  const role = id.replace('-thread', '');
  const projectId = 'target-project';
  const threadMode = 'continue' as const;
  const schedule = { type: 'interval' as const, everyMs: 300_000 };
  return { kind: 't3-schedules' as const, home: '/fixture', environmentId: 'local-t3', timeZone: 'UTC', tasks: [
    { id: 'timer-' + role, enabled: true, title: 'i247:target:' + role, projectId, threadId: id, threadMode, schedule, prompt },
  ], thread: { id, archivedAt: null, deletedAt: null, projectId, modelSelection: { ...modelSelection, options },
    runtimeMode: 'auto' as const, interactionMode: 'default' as const } };
}

function startup() {
  return invoke(['startup', '--ade', 't3']).then(result => JSON.parse(result) as unknown);
}

async function apply(role: 'supervisor' | 'coordinator') {
  return JSON.parse(await invoke(['schedule', 'apply', '--id', role, '--role', role, '--session', role + '-thread'])) as unknown;
}

beforeEach(() => {
  configure('ade');
  caller('t3');
  updateStartupConfig(config => {
    config.profiles.control = profile;
    config.roles = Object.fromEntries(Object.keys(roles).map(role => [role,
      { ...config.roles.dispatcher, profile: 'control' }]));
    config.profiles.delegate = delegateProfile;
    config.roles.implementer.profile = 'delegate';
    config.topology = { entrypoint: 'supervisor', actors: roles };
    const { tick } = config.scheduling!.schedules;
    config.scheduling!.schedules = {
      supervisor: { ...tick, owner: 'supervisor', audience: ['supervisor'] },
      coordinator: { ...tick, owner: 'coordinator', audience: ['coordinator'] },
    };
  });
  vi.mocked(readT3ProviderUsage).mockResolvedValue({ environmentId: 'local-t3', complete: true, providers: [
    { instanceId: 'team-a', driver: 'claudeAgent', enabled: true, installed: true, auth: { status: 'authenticated' },
      usageLimits: { checkedAt: '2026-12-30T20:00:00Z', windows: [{ id: 'fixture-window', label: 'Session', kind: 'session', usedPercent: 19 }] }, models: [
      { slug: model, capabilities: { optionDescriptors: [{ id: 'effort', type: 'select', options: [{ id: 'low' }, { id: 'medium' }] }] } },
    ] },
    { instanceId: 'codex-team', driver: 'codex', enabled: true, installed: true, auth: { status: 'authenticated' }, models: [
      { slug: delegateProfile.model, capabilities: { optionDescriptors: [
        { id: 'reasoningEffort', type: 'select', options: [{ id: 'medium' }] },
        { id: 'serviceTier', type: 'select', options: [{ id: 'default' }] },
      ] } },
    ] },
  ] });
  vi.mocked(readEffectiveT3Profile).mockResolvedValue(undefined);
});

it('uses the same effective profile for standalone and coordinator-owned delegate instructions', async () => {
  await expect(startup()).resolves.toMatchObject({ hostAction: {
    tool: 't3_thread_launch', environmentId: 'local-t3', role: 'supervisor', bindingKey: 'supervisor', profile,
    modelSelection: { ...modelSelection, options: { effort: 'medium' } },
  } });
  const route = { parent: 'coordinator', hostTool: 'delegate_task', environmentId: 'local-t3' };
  const expected = [
    asymmetric.objectContaining({ ...route, role: 'implementer', provider: 'codex', target: {
      providerInstanceId: 'codex-team', model: delegateProfile.model, options: { reasoningEffort: 'medium', serviceTier: 'default' },
    } }),
    asymmetric.objectContaining({ ...route, role: 'reviewer', provider: 'claude',
      target: { providerInstanceId: 'team-a', model, options: { effort: 'medium' } } }),
  ];
  const launches: unknown = JSON.parse(await invoke(['briefing', '--role', 'coordinator', '--section', 'launch']));
  expect(launches).toEqual(expected);
  const briefing: unknown = JSON.parse(await invoke(['briefing', '--role', 'coordinator']));
  expect(briefing).toHaveProperty('launch', expected);
  await expect(invoke(['briefing', '--role', 'coordinator', '--section', 'runtime'])).resolves.toContain('i247');
});

it('binds the projected Codex delegate under its explicit parent and retains start readiness', async () => {
  const config = loadConfig(fixture.path);
  register('coordinator');
  const receipt = JSON.parse(await invoke(['briefing', '--role', 'coordinator', '--section', 'launch'])) as unknown;
  expect(receipt).toEqual(asymmetric.arrayContaining([asymmetric.objectContaining({
    role: 'implementer', parent: 'coordinator', hostTool: 'delegate_task',
    target: { providerInstanceId: 'codex-team', model: 'gpt-6.3-astra', options: { reasoningEffort: 'medium', serviceTier: 'default' } },
  })]));
  const worker = { role: 'implementer', sessionId: 'worker-thread', owner: 'imp-7', id: 'trial-assignment',
    workCycle: 1, scope: ['AC-01'], reference: 'worker-reference', at: '2026-12-30T20:01:00Z', active: true };
  const thread = { threadId: worker.sessionId, parentThreadId: 'coordinator-thread', relationshipToParent: 'subagent' };
  vi.spyOn(t3Thread, 'readT3Thread').mockReturnValue({ thread });
  const blocked = delegateStart(config, worker, 7, null);
  expect(blocked).toMatchObject({ state: 'blocked', nextCommand: asymmetric.stringContaining('state bind') });
  const args = blocked!.nextCommand!.match(/'[^']*'|[^\s]+/g)!.slice(1).map(word => word.replace(/^'|'$/g, ''));
  const configFlag = args.indexOf('--config');
  if (configFlag !== -1) args.splice(configFlag, 2);
  expect(JSON.parse(await invoke(args)))
    .toMatchObject({ registered: { threadId: worker.sessionId, placement: {
      kind: 'delegate', role: 'implementer', task: '7', parentRole: 'coordinator', parentThreadId: thread.parentThreadId,
    } } });
  expect(delegateStart(loadConfig(fixture.path), worker, 7, null)).toMatchObject({ state: 'ready' });
  expect(coreStore(config).read()?.schedules).toBeUndefined();
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

async function connectT3ProfileHost() {
  const observe = await vi.importActual<typeof import('../../src/ade/t3/observe.js')>('../../src/ade/t3/observe.js');
  const providerHost = await vi.importActual<typeof import('../../src/ade/t3/provider-usage.js')>('../../src/ade/t3/provider-usage.js');
  const profileHost = await vi.importActual<typeof import('../../src/ade/t3/profile-readback.js')>('../../src/ade/t3/profile-readback.js');
  const inventory = await readT3ProviderUsage(undefined, undefined);
  vi.mocked(readT3ProviderUsage).mockImplementation(providerHost.readT3ProviderUsage);
  vi.mocked(readEffectiveT3Profile).mockImplementation(profileHost.readEffectiveT3Profile);
  vi.mocked(observeT3ScheduleDestination).mockImplementation(observe.observeT3ScheduleDestination);
  vi.mocked(writeT3Schedule).mockImplementation(observe.writeT3Schedule);

  const supervisor = snapshot('supervisor-thread', undefined);
  const coordinator = snapshot('coordinator-thread', medium);
  const tasks = [...supervisor.tasks];
  const created = coordinator.tasks[0];
  const writes: unknown[] = [];
  const state = { confirmed: false, tasks, writes, created };
  reply.thread = id => Response.json({ projection: {
    thread: id === supervisor.thread.id ? supervisor.thread : coordinator.thread,
  } });
  const nativeSession = native.getMockImplementation()!;
  native.mockImplementation((file, args, options, callback) => {
    if (args[0] !== 'thread' || args[1] !== 'configure') return nativeSession(file, args, options, callback);
    expect(args.at(-1)).toBe('supervisor-thread');
    callback(null, JSON.stringify({ ...modelSelection, ...(state.confirmed && { options: medium }) }));
  });
  send.mockImplementation((raw, socket) => {
    const request = raw as { tag: string; payload: { commandId: string } };
    switch (request.tag) {
      case 'server.getConfig':
        frame(socket, exitSuccess({ providers: inventory.providers }));
        break;
      case 'scheduledTasks.subscribe':
        frame(socket, JSON.stringify(chunk({ timeZone: 'UTC', tasks })));
        break;
      case 'scheduledTasks.upsert':
        writes.push(request);
        created.id = 'scheduled-task:' + request.payload.commandId;
        tasks.push(created);
        socket.close();
        break;
      default:
        throw new Error(`Unexpected T3 request: ${request.tag}`);
    }
  });
  return state;
}

async function verifyT3Bindings() {
  const previousExit = process.exitCode;
  mockRepositoryEvidence();
  try {
    const report = JSON.parse(await invoke(['config', 'check', '--bindings', '--ade', 't3'])) as unknown;
    expect(report).toHaveProperty('bindings', asymmetric.arrayContaining([
      asymmetric.objectContaining({ kind: 'branch', status: 'confirmed', resolvedBranch: 'main' }),
      asymmetric.objectContaining({ kind: 'profile', path: 'roles.supervisor.profile', status: 'confirmed', account: 'team-a' }),
      asymmetric.objectContaining({ kind: 'quota', path: 'roles.supervisor.profile', remainingPercent: 81 }),
      asymmetric.objectContaining({ kind: 'profile', path: 'roles.implementer.profile', status: 'confirmed', account: 'codex-team' }),
      asymmetric.objectContaining({ kind: 'quota', path: 'roles.implementer.profile', status: 'unknown', detail: 'quota_unavailable_from_ade' }),
    ]));
  } finally { process.exitCode = previousExit; }
}

it('creates the coordinator timer while supervisor effort is unverified, then restores both exact timers', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T20:01:00Z') });
  const host = await connectT3ProfileHost();
  await verifyT3Bindings();
  await expect(startupFromHello()).resolves.toMatchObject({
    hostAction: { role: 'supervisor', modelSelection: { instanceId: 'team-a', model, options: { effort: 'medium' } } },
  });
  register('supervisor');
  register('coordinator');
  await expect(startupFromHello()).resolves.toMatchObject({ schedules: [
    { id: 'supervisor', status: 'unknown', next: asymmetric.stringContaining('supervisor-thread') },
    { id: 'coordinator', status: 'missing' },
  ] });
  await expect(apply('coordinator')).resolves.toMatchObject({ action: 'created' });
  await expect(apply('supervisor')).rejects.toThrow('effort: unknown');
  const pending = await startupFromHello();
  expect(pending.step).not.toBe('done');
  expect(pending).toMatchObject({ schedules: [
    { id: 'supervisor', status: 'unknown' },
    { id: 'coordinator', status: 'match', candidates: [{ task: { id: host.created.id, threadId: 'coordinator-thread' } }] },
  ] });
  expect(await startupFromHello()).toEqual(pending);
  host.confirmed = true;
  await expect(apply('supervisor')).resolves.toMatchObject({
    action: 'reused', candidates: [{ task: { id: 'timer-supervisor', threadId: 'supervisor-thread' } }],
  });
  await expect(apply('coordinator')).resolves.toMatchObject({ action: 'reused' });
  await expect(startupFromHello()).resolves.toMatchObject({ step: 'done' });
  const config = loadConfig(fixture.path);
  setOwnerStop(config, 'owner-stop:target', 'Controlled owner STOP');
  const stopped = coreStore(config).read();
  await expect(startupFromHello()).resolves.toMatchObject({ step: 'owner-resume' });
  await expect(apply('coordinator')).rejects.toThrow('STOP hold');
  expect(coreStore(config).read()).toEqual(stopped);
  expect(host.writes).toEqual([asymmetric.objectContaining({ tag: 'scheduledTasks.upsert', payload: asymmetric.objectContaining({
    threadId: 'coordinator-thread', threadMode: 'continue', projectId: 'target-project',
    title: 'i247:target:coordinator', enabled: true, schedule: { type: 'interval', everyMs: 300_000 }, prompt,
  }) })]);
});

it.each([
  [[], 'unknown'],
  [null, 'unknown'],
  [[{ id: 'effort', value: 'low' }], 'mismatch'],
  [[...medium, { id: 'effort', value: 'low' }], 'unknown'],
  [[{ id: 'reasoningEffort', value: 'medium' }], 'unknown'],
  [[...medium, { id: 'effort', value: 7 }], 'unknown'],
])('keeps the existing timer when observed options %j are %s', async (options, status) => {
  register('supervisor');
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue(snapshot('supervisor-thread', options));
  await expect(apply('supervisor')).rejects.toThrow('supervisor: ' + status);
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it('withholds standalone and delegate projections when the inventory is incomplete', async () => {
  vi.mocked(readT3ProviderUsage).mockRejectedValue(new Error('catalog unavailable'));
  await expect(startup()).resolves.toMatchObject({ step: 'standalone-profile', next: asymmetric.stringContaining('--ade t3') });
  const launches: unknown = JSON.parse(await invoke(['briefing', '--role', 'coordinator', '--section', 'launch']));
  expect(launches).toMatchObject(['implementer', 'reviewer'].map(role => ({ role, profileProblems: [{ verdict: 'unknown' }] })));
});

it('accepts keyed settings and refuses readback for a different instance', async () => {
  register('supervisor');
  const read = vi.mocked(observeT3ScheduleDestination);
  read.mockResolvedValueOnce(snapshot('supervisor-thread', { effort: 'medium' }))
    .mockResolvedValueOnce(snapshot('supervisor-thread', []));
  await expect(apply('supervisor')).resolves.toMatchObject({ action: 'reused' });
  vi.mocked(readEffectiveT3Profile).mockResolvedValue({ ...modelSelection, instanceId: 'team-b', options: medium });
  await expect(apply('supervisor')).rejects.toThrow('instanceId: mismatch');
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it('keeps the timer unverified when the provider inventory fails or comes from a different environment', async () => {
  register('supervisor');
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue(snapshot('supervisor-thread', medium));
  vi.mocked(readT3ProviderUsage).mockRejectedValueOnce(new Error('provider inventory unavailable'))
    .mockResolvedValueOnce({ environmentId: 'elsewhere', complete: true, providers: [] });
  await expect(apply('supervisor')).rejects.toThrow('instanceId: unknown');
  await expect(apply('supervisor')).rejects.toThrow('instanceId: unknown');
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it('offers no launch for a known instance with an unsupported option value', async () => {
  updateStartupConfig(config => { config.profiles.control.effort = 'max'; });
  await expect(startup()).resolves.toMatchObject({ step: 'standalone-profile',
    checked: asymmetric.stringContaining('low, medium') });
  register('supervisor');
  vi.mocked(observeT3ScheduleDestination).mockResolvedValue(snapshot('supervisor-thread', medium));
  await expect(apply('supervisor')).rejects.toThrow('effort: unsupported');
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it('projects Kimi reasoning effort through the option advertised by the exact instance', async () => {
  const kimi = { provider: 'kimi', model: 'kimi-code/k3', effort: 'high' };
  updateStartupConfig(config => { config.profiles.control = kimi; });
  vi.mocked(readT3ProviderUsage).mockResolvedValue({ environmentId: 'local-t3', complete: true, providers: [{
    instanceId: 'kimi-team', driver: 'kimi', enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug: kimi.model, capabilities: { optionDescriptors: [
      { id: 'thinking', role: 'reasoning', type: 'select', options: [{ id: 'low' }, { id: 'high' }] },
    ] } }],
  }] });
  await expect(startupFromHello()).resolves.toMatchObject({
    hostAction: { role: 'supervisor', modelSelection: { instanceId: 'kimi-team', model: kimi.model, options: { thinking: 'high' } } },
  });
});
