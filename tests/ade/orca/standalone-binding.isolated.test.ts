import '../../fixtures/onboarding/startup-mocks.js';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { verifyOrcaStandaloneBinding } from '../../../src/ade/orca/standalone-binding.js';
import { schedulePrecheck } from '../../../src/ade/orca/schedule-precheck.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { orcaProfileModels } from '../../fixtures/config-fixture.js';
import { probe } from '../../../src/onboarding/process.js';
import { loadConfig } from '../../../src/config/file.js';
import { caller, chatProfile, completeRun, configure, discoveryPrompt, fixture, host, invoke, orca, profile, prompt, recordDiscovery, role, session, startup, startupFromHello, timerId, updateStartupConfig, workspace } from '../../fixtures/onboarding/startup-native.js';

type ChatObservation = { backend: string; sessionId: string; surface: string };

const claude = { provider: 'claude', model: 'claude-fable-5-2', effort: 'medium' };

function setup(selected = claude) {
  configure('ade', false);
  updateStartupConfig(config => { config.profiles.worker = selected; });
  observeAgent(selected.provider);
  const bind = (observation: ChatObservation = { backend: 'orca', sessionId: session, surface: 'chat' }, target = role) =>
    invoke(['state', 'bind', '--role', role, '--session', session, '--key', target, '--value', observation.sessionId,
      '--text', 'Controlled native chat observation', '--placement', JSON.stringify({ kind: 'standalone', role: target, session: observation })]);
  return { bind, store: coreStore(loadConfig(fixture.path)) };
}

function saveProfile(model: string) {
  chatProfile({ model, effort: claude.effort }, session, workspace, claude.provider);
}

it.each(['project root', 'linked worktree'] as const)('records a matching native Claude chat in the %s through state bind', async location => {
  const { bind, store } = setup();
  if (location === 'linked worktree') {
    const linked = join(fixture.root, 'linked');
    observeWorkspace(linked, '/selected/.git');
  }
  saveProfile(claude.model);
  await bind();
  expect(store.read()?.bindings[role]).toMatchObject({ status: 'registered', session: { backend: 'orca', sessionId: session, surface: 'chat' } });
  const result = await startup('--ade', 'orca');
  expect(result.orcaPlan?.roles[0]).toMatchObject({ binding: true, action: 'reuse', session: { sessionId: session } });
});

it('requires workspace and live profile evidence for Codex too', async () => {
  const { bind, store } = setup({ provider: 'codex', model: 'configured', effort: 'medium' });
  const worktrees = host.worktrees;
  host.worktrees = undefined;
  await expect(bind()).rejects.toThrow('complete local Orca worktree readback');
  host.worktrees = worktrees;
  await expect(bind()).rejects.toThrow('Orca chat profile mismatch');
  expect(store.read()?.bindings[role]).toBeUndefined();
});

function observeAgent(agent: string) {
  host.chatRead = { ...host.chatRead, places: [{ kind: 'chat', hostId: 'local', agent, worktreeId: workspace }] };
}

function observeWorkspace(path: string, commonDir: string) {
  host.worktrees = { truncated: false, worktrees: [{ id: workspace, path, hostId: 'local', isArchived: false, isBare: false }] };
  host.gitProjects.set(fixture.root, '/selected/.git');
  host.gitProjects.set(path, commonDir);
}

it.each<[string, () => void, string, ChatObservation?, string?]>([
  ['wrong provider', () => observeAgent(profile.provider), 'configured provider claude'],
  ['foreign Git project', () => observeWorkspace(join(fixture.root, 'foreign'), '/foreign/.git'), 'its Git project'],
  ['wrong model', () => saveProfile('claude-other'), 'Orca chat profile mismatch'],
  ['missing configured timer', () => {
    configure('ade', true);
    updateStartupConfig(config => { config.profiles.worker = claude; });
  }, 'reconcile the existing workspace automation identity'],
  ['different chat ID', () => {
    host.chatRead = { ...host.chatRead, orcaSessionId: 'another-chat' };
  }, 'verify the exact local chat and workspace ID'],
  ['missing exact chat profile', () => {}, 'Orca chat profile mismatch'],
  ['unconfirmed arbitrary provider', () => {
    const provider = 'unverified-provider';
    updateStartupConfig(config => { config.profiles.worker = { ...claude, provider }; });
    observeAgent(provider);
  }, 'Orca chat profile mismatch'],
  ['terminal surface', () => {}, 'require a native chat', { backend: 'orca', sessionId: session, surface: 'terminal' }],
  ['unknown role', () => {}, 'requires a configured role: unknown-role', undefined, 'unknown-role'],
])('refuses %s before writing', async (_scenario, arrange, message, observation, target = role) => {
  const { bind, store } = setup();
  arrange();
  await expect(bind(observation, target)).rejects.toThrow(message);
  expect(store.read()?.bindings[target]).toBeUndefined();
});

it('continues in an existing Claude chat when Orca cannot select a model at launch', async () => {
  const { bind } = setup();
  caller('orca');
  host.launchHelp = '--surface';
  const result = await startupFromHello();
  expect(result.orcaPlan?.roles[0]).toMatchObject({ binding: false, action: 'reconcile' });
  expect(result.next).toContain('Choose an existing native claude chat');
  expect(result.next).toContain('state bind');
  expect(result.next).not.toContain('--model');
  chatProfile({ model: claude.model, effort: claude.effort }, session, workspace, claude.provider);
  await bind();
  expect((await startupFromHello()).orcaPlan?.roles[0]).toMatchObject({
    action: 'reuse', binding: true, profile: claude, session: { sessionId: session },
  });
});

it.each(Object.entries(orcaProfileModels))('binds a %s timer and rechecks the same chat with live settings', async (provider, model) => {
  const { bind, store } = setup({ provider, model, effort: 'low' });
  updateStartupConfig(config => { config.scheduling!.schedules.tick.enabled = true; });
  const plan = await startup('--ade', 'orca');
  expect(plan.next).toContain(`'--provider' '${provider}'`);
  host.timers = [{ id: timerId, name: `i247:${store.read()!.installation.id}:${role}` }];
  host.readback.agentId = provider;
  recordDiscovery(discoveryPrompt(plan.next));
  host.runs = [completeRun('manual')];

  host.liveOptions.set(session, { models: [{ id: model }] });
  await expect(bind()).rejects.toThrow('effective profile');
  host.liveOptions.set(session, { current: { model, effort: 'low', confirmed: ['model'] } });
  await expect(bind()).rejects.toThrow('effective profile');
  host.liveOptions.set(session, { current: { model, effort: 'low', confirmed: ['model', 'effort'] } });
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0]).toMatchObject({ action: 'bind', automationId: timerId });
  await bind();
  const first = (await startup('--ade', 'orca')).orcaPlan?.roles[0];
  expect(first).toMatchObject({ action: 'reuse', automationId: timerId, session: { sessionId: session } });
  host.transcripts.delete(session);
  host.briefing = [...first!.prompt!.matchAll(/i247 (?:briefing|counterparts) [a-f0-9]{64}/g)].map(item => item[0]).join('\n');
  const config = loadConfig(fixture.path);
  Object.assign(host.readback, { prompt, precheck: { command: schedulePrecheck(config, 'tick', orca) } });
  const apply = () => invoke(['schedule', 'apply', '--id', 'tick', '--role', role, '--session', session]);
  await apply();
  expect((await startup('--ade', 'orca')).next).toContain('enable the verified timer');
  host.readback.enabled = true;
  await invoke(['schedule', 'admit', '--id', 'tick']);
  host.runs = [completeRun('scheduled'), { ...completeRun('manual'), id: 'working-run' }, ...host.runs];
  await apply();
  const before = store.read();
  verifyOrcaStandaloneBinding(config, role, { backend: 'orca', sessionId: session, surface: 'chat' });
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0]).toMatchObject({
    action: 'reuse', automationId: timerId, session: { sessionId: session },
    runs: [{ id: 'scheduled-run', sessionId: session }],
  });
  expect(store.read()).toEqual(before);
});

it.each(Object.entries(orcaProfileModels))('accepts %s untimed with disabled and absent portable schedules', async (provider, model) => {
  const { bind } = setup({ provider, model, effort: 'low' });
  chatProfile({ model, effort: 'low' }, session, workspace, provider);
  await bind();
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0]).toMatchObject({ binding: true });
  updateStartupConfig(config => { delete config.scheduling!.schedules.tick; });
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0]).toMatchObject({ binding: true });
});

it('refuses a run that points to the other role’s chat in the same workspace', async () => {
  const { bind, store } = setup();
  updateStartupConfig(config => { config.scheduling!.schedules.tick.enabled = true; });
  const plan = await startup('--ade', 'orca');
  const peer = 'peer-chat';
  host.otherChats.set(peer, { ...host.chatRead, orcaSessionId: peer });
  host.timers = [{ id: timerId, name: `i247:${store.read()!.installation.id}:${role}` }];
  host.readback.agentId = claude.provider;
  recordDiscovery(discoveryPrompt(plan.next));
  host.runs = [{ ...completeRun('manual'), workspaceId: 'foreign-workspace' }];
  await expect(bind()).rejects.toThrow('completed manual discovery');
  host.runs = [{ ...completeRun('manual'), chatSessionId: peer }];
  chatProfile({ model: claude.model, effort: claude.effort }, peer, workspace, claude.provider);
  host.transcripts.set(peer, { kind: 'chat', orcaSessionId: peer, entries: [{ role: 'user', text: 'Discovery for a different role' }] });
  await expect(bind({ backend: 'orca', sessionId: peer, surface: 'chat' })).rejects.toThrow('completed manual discovery');
  vi.stubEnv('I247_INVOKED_LAUNCHER', undefined);
  host.runs = [completeRun('manual')];
  await expect(bind()).rejects.toThrow('completed manual discovery');
  expect(store.read()?.bindings[role]).toBeUndefined();
});

it('requires the local executable and initialized installation before binding an enabled timer', async () => {
  const { bind } = setup();
  updateStartupConfig(config => {
    config.scheduling!.schedules.tick.enabled = true;
    config.state.directory = join(fixture.root, 'uninitialized');
  });
  await expect(bind()).rejects.toThrow('Initialize the installation');
  vi.stubEnv('PATH', '');
  vi.stubEnv('ORCA_CLI_COMMAND', '');
  vi.stubEnv('XDG_CONFIG_HOME', fixture.root);
  await expect(bind()).rejects.toThrow('Register the local Orca CLI');
});

it('reads a bound Claude chat from verified T3 startup and recovers when the Orca observation differs', async () => {
  const { bind, store } = setup();
  updateStartupConfig(config => {
    config.roles.observer = config.roles[role];
    config.topology.actors = { ...config.topology.actors, observer: { placement: 'standalone' } };
    config.scheduling!.threads = { observer: 'observed-t3-peer' };
  });
  saveProfile(claude.model);
  await bind();
  expect((await startup('--ade', 'orca')).orcaPlan?.roles[0]?.binding).toBe(true);

  caller('t3');
  expect(await startup()).toMatchObject({ selectedADE: 't3', step: 'schedules' });
  const registered = store.read()?.bindings[role];

  observeAgent('codex');
  expect(await startup()).toMatchObject({ selectedADE: 't3', step: 'chat-observation' });
  observeAgent('claude');
  observeWorkspace(join(fixture.root, 'foreign'), '/foreign/.git');
  expect(await startup()).toMatchObject({ selectedADE: 't3', step: 'chat-observation' });
  expect(store.read()?.bindings[role]).toEqual(registered);
});

it('keeps timer roles independent when one provider awaits effective effort confirmation', async () => {
  const kimi = { provider: 'kimi', model: 'kimi-code/k3', effort: 'low' };
  const { bind, store } = setup(kimi);
  caller('orca');
  const peer = 'supervisor';
  const peerTimer = 'peer-timer';
  const peerChat = 'peer-chat';
  updateStartupConfig(config => {
    const tick = config.scheduling!.schedules.tick;
    tick.enabled = true;
    config.profiles.peer = claude;
    config.roles[peer] = { ...config.roles[role], profile: 'peer' };
    config.roles.implementer = { ...config.roles[peer] };
    config.topology.actors = { ...config.topology.actors,
      [peer]: { placement: 'standalone' },
      implementer: { placement: 'delegate', parent: peer },
    };
    config.scheduling!.schedules.peer = { ...tick, owner: peer, audience: [peer] };
  });
  const initial = (await startupFromHello()).orcaPlan!;
  expect(initial.delegates).toEqual([asymmetric.objectContaining({
    role: 'implementer', parent: peer, profile: claude, profileEvidence: 'unknown',
  })]);
  expect(initial.schedules?.some(schedule => schedule.owner === 'implementer')).toBe(false);
  const installation = store.read()!.installation.id;
  host.timers = [{ id: timerId, name: `i247:${installation}:${role}` }, { id: peerTimer, name: `i247:${installation}:${peer}` }];
  host.readback.agentId = kimi.provider;
  recordDiscovery(discoveryPrompt(initial.roles[0].next!));
  host.runs = [completeRun('manual')];
  const peerPrompt = discoveryPrompt(initial.roles[1].next!);
  host.otherTimers.set(peerTimer, { ...host.readback, id: peerTimer, agentId: claude.provider, prompt: peerPrompt });
  host.otherRuns.set(peerTimer, [{ ...completeRun('manual'), id: 'peer-discovery', automationId: peerTimer, chatSessionId: peerChat }]);
  host.otherChats.set(peerChat, { ...host.chatRead, orcaSessionId: peerChat,
    places: [{ kind: 'chat', hostId: 'local', worktreeId: workspace, agent: claude.provider }] });
  host.transcripts.set(peerChat, { kind: 'chat', orcaSessionId: peerChat, entries: [{ role: 'user', text: peerPrompt }] });
  host.liveOptions.set(session, { current: { model: kimi.model, effort: kimi.effort, confirmed: ['model'] } });
  chatProfile({ model: claude.model, effort: claude.effort }, peerChat, workspace, claude.provider);

  const planned = (await startupFromHello()).orcaPlan!;
  expect(planned.roles[0]).toMatchObject({ role, automationId: timerId, binding: false, session: { sessionId: session } });
  expect(planned.roles[0].next).toContain('Keep automation');
  expect(planned.roles[1]).toMatchObject({ role: peer, automationId: peerTimer, action: 'bind', session: { sessionId: peerChat } });
  await invoke(['state', 'bind', '--role', peer, '--session', peerChat, '--key', peer, '--value', peerChat, '--text', 'Verified controlled discovery',
    '--placement', JSON.stringify({ kind: 'standalone', role: peer, session: { backend: 'orca', sessionId: peerChat, surface: 'chat' } })]);
  expect((await startupFromHello()).orcaPlan?.roles[1]).toMatchObject({ binding: true, action: 'reuse' });
  expect(() => verifyOrcaStandaloneBinding(loadConfig(fixture.path), role, { backend: 'orca', sessionId: peerChat, surface: 'chat' }))
    .toThrow('already bound to another role');
  expect(store.read()?.bindings[role]).toBeUndefined();
  const retained = store.read();
  await expectStableTimers(peerTimer);
  expect(store.read()).toEqual(retained);

  host.liveOptions.set(session, { current: { model: kimi.model, effort: kimi.effort, confirmed: ['model', 'effort'] } });
  expect((await startupFromHello()).orcaPlan?.roles[0]).toMatchObject({ action: 'bind', automationId: timerId });
  await bind();
  expect((await startupFromHello()).orcaPlan?.roles).toMatchObject([
    { binding: true, automationId: timerId, session: { sessionId: session } },
    { binding: true, automationId: peerTimer, session: { sessionId: peerChat } },
  ]);
  expect(store.read()?.bindings[peer]).toEqual(retained?.bindings[peer]);
  expect(orcaTimerWrites()).toEqual([]);
});

it('inspects the disabled Orca timer by ID after the authorized create response is lost', async () => {
  const { store } = setup();
  caller('orca');
  updateStartupConfig(config => { config.scheduling!.schedules.tick.enabled = true; });
  const next = (await startupFromHello()).next;
  const command = next.split(' with ')[1].split(" '--prompt' '")[0];
  const [executable, ...flags] = (command.match(/'[^']*'|[^\s]+/g) ?? [])
    .map(word => word.replace(/^'|'$/g, ''));
  const args = [...flags, '--prompt', discoveryPrompt(next)];
  const name = `i247:${store.read()!.installation.id}:${role}`;
  expect([executable, ...args.slice(0, 12)]).toEqual([
    orca, 'automations', 'create', '--environment', 'local', '--json', '--workspace-mode', 'existing',
    '--disabled', '--reuse-session', '--name', name, '--workspace',
  ]);
  expect(args.slice(12, 15)).toEqual([`id:${workspace}`, '--provider', claude.provider]);
  const original = vi.mocked(probe).getMockImplementation()!;
  vi.mocked(probe).mockImplementation((tool, input, ...rest) => {
    if (tool !== executable || input[0] !== 'automations' || input[1] !== 'create' || input.includes('--help')) {
      return original(tool, input, ...rest);
    }
    host.timers.push({ id: timerId, name });
    Object.assign(host.readback, { agentId: claude.provider, prompt: input.at(-1) });
    return undefined;
  });
  expect(probe(executable, args, fixture.root)).toBeUndefined();
  const restored = await startupFromHello();
  expect(restored.orcaPlan?.roles[0]).toMatchObject({ automationId: timerId });
  expect(restored.next).toContain(`Run now once on disabled automation ${timerId}`);
  expect(await startupFromHello()).toEqual(restored);
  expect(host.timers).toEqual([{ id: timerId, name }]);
  expect(orcaTimerWrites()).toEqual([[executable, args, fixture.root]]);
});

async function expectStableTimers(peerTimer: string) {
  const pending = await startupFromHello();
  expect(await startupFromHello()).toEqual(pending);
  expect(host.readback.enabled).toBe(false);
  expect(host.timers.map(timer => timer.id)).toEqual([timerId, peerTimer]);

}

function orcaTimerWrites() {
  return vi.mocked(probe).mock.calls.filter(([tool, input]) => tool === orca && input[0] === 'automations'
    && ['create', 'edit', 'enable'].includes(input[1]) && !input.includes('--help'));
}
