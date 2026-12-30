import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { configure, caller, fixture, invoke, prompt, updateStartupConfig } from '../fixtures/onboarding/startup-native.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';
import { readEffectiveT3Profile } from '../../src/ade/t3/profile-readback.js';
import { readT3ProviderUsage } from '../../src/ade/t3/provider-usage.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { loadConfig } from '../../src/config/file.js';

const model = 'claude-opus-5-6';
const profile = { provider: 'claude', model, effort: 'medium' };
const modelSelection = { instanceId: 'team-a', model };
const medium = [{ id: 'effort', value: 'medium' }];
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
    config.topology = { entrypoint: 'supervisor', actors: roles };
    const { tick } = config.scheduling!.schedules;
    config.scheduling!.schedules = {
      supervisor: { ...tick, owner: 'supervisor', audience: ['supervisor'] },
      coordinator: { ...tick, owner: 'coordinator', audience: ['coordinator'] },
    };
  });
  vi.mocked(readT3ProviderUsage).mockResolvedValue({ environmentId: 'local-t3', complete: true, providers: [
    { instanceId: 'team-a', driver: 'claudeAgent', enabled: true, installed: true, auth: { status: 'authenticated' }, models: [
      { slug: model, capabilities: { optionDescriptors: [{ id: 'effort', type: 'select', options: [{ id: 'low' }, { id: 'medium' }] }] } },
    ] },
  ] });
  vi.mocked(readEffectiveT3Profile).mockResolvedValue(undefined);
});

it('uses the same effective profile for standalone and coordinator-owned delegate instructions', async () => {
  await expect(startup()).resolves.toMatchObject({ hostAction: {
    tool: 't3_thread_launch', environmentId: 'local-t3', role: 'supervisor', bindingKey: 'supervisor', profile,
    modelSelection: { ...modelSelection, options: { effort: 'medium' } },
  } });
  const expected = ['implementer', 'reviewer'].map(role => asymmetric.objectContaining({
    role, parent: 'coordinator', hostTool: 'delegate_task', provider: 'claude', environmentId: 'local-t3',
    target: { providerInstanceId: 'team-a', model, options: { effort: 'medium' } },
  }));
  const launches: unknown = JSON.parse(await invoke(['briefing', '--role', 'coordinator', '--section', 'launch']));
  expect(launches).toEqual(expected);
  const briefing: unknown = JSON.parse(await invoke(['briefing', '--role', 'coordinator']));
  expect(briefing).toHaveProperty('launch', expected);
  await expect(invoke(['briefing', '--role', 'coordinator', '--section', 'runtime'])).resolves.toContain('i247');
});

it('continues with the coordinator timer while supervisor effort is unverified, then reuses both exact timers', async () => {
  register('supervisor');
  register('coordinator');
  vi.mocked(observeT3ScheduleDestination).mockImplementation(async id =>
    snapshot(id, id === 'supervisor-thread' ? undefined : medium));
  await expect(apply('coordinator')).resolves.toMatchObject({ action: 'reused' });
  await expect(startup()).resolves.toMatchObject({ schedules: [
    { id: 'supervisor', status: 'unknown', next: asymmetric.stringContaining('supervisor-thread') },
    { id: 'coordinator', status: 'match' },
  ] });
  await expect(apply('supervisor')).rejects.toThrow('effort: unknown');
  expect(readEffectiveT3Profile).toHaveBeenCalledWith('/fixture', 'supervisor-thread');
  vi.mocked(readEffectiveT3Profile).mockResolvedValue({ ...modelSelection, options: medium });
  await expect(apply('supervisor')).resolves.toMatchObject({ action: 'reused' });
  await expect(startup()).resolves.toMatchObject({ step: 'done' });
  expect(writeT3Schedule).not.toHaveBeenCalled();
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
