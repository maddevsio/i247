import { expect, it, vi } from 'vitest';
import { caller, chatProfile, completeRun, configure, fixture, host, invoke, orca, profile, role, startup, timerId, updateStartupConfig, workspace } from '../../fixtures/onboarding/startup-native.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { loadConfig } from '../../../src/config/file.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { probe } from '../../../src/onboarding/process.js';

const supervisor = 'supervisor';
const sessionId = 'supervisor-chat';

function prepare() {
  configure('orca', false);
  updateStartupConfig(config => {
    config.roles[role].permissions = ['task.assign'];
    config.roles[supervisor] = { ...config.roles[role], permissions: ['supervision.read'] };
    config.topology = { entrypoint: supervisor, actors: { ...config.topology.actors, [supervisor]: { placement: 'standalone' } } };
  });
  caller('orca');
  host.sendHelp = 'Usage: orca agent send <id> <text>\n--environment';
  return loadConfig(fixture.path);
}

const send = "agent send 'orca_session_id:supervisor-chat' '<message>' --environment local";
const routes = {
  verified: send,
  claude: send,
  stale: 'reconcile the registered binding for supervisor',
  conflict: 'reconcile the registered binding for supervisor',
  missing: 'No registered supervisor chat',
  'profile mismatch': 'registered Orca supervisor chat for supervisor is unverified',
  unverified: 'registered Orca supervisor chat for supervisor is unverified',
  unavailable: 'verify the Orca messaging capability',
  'same chat': 'caller and supervisor resolve to the same Orca session',
  mixed: 'registered T3 session supervisor-chat',
};

it.each(Object.entries(routes))('shows the %s route in startup and briefing', async (state, expected) => {
  const config = prepare();
  const target = state === 'same chat' ? 'caller-chat' : sessionId;
  if (state === 'mixed') registerBinding(config, supervisor, target, 'controlled T3 receipt');
  else if (state !== 'missing') registerBinding(config, supervisor, target, 'controlled Orca receipt', undefined,
    { backend: 'orca', sessionId: target, surface: 'chat' });
  if (state === 'stale') coreStore(config).update((state, save) => {
    state!.bindings[supervisor].status = 'stale';
    save(state!);
  });
  if (state === 'claude') updateStartupConfig(current => {
    current.profiles.supervision = { provider: 'claude', model: 'claude-opus-4-8' };
    current.roles[supervisor].profile = 'supervision';
  });
  if (state === 'conflict') updateStartupConfig(current => { current.scheduling!.threads = { [supervisor]: 'pinned-t3' }; });
  if (state === 'claude') {
    host.otherChats.set(target, { ...host.chatRead, orcaSessionId: target,
      places: [{ kind: 'chat', hostId: 'local', agent: 'claude', worktreeId: workspace }] });
    chatProfile({ model: 'claude-opus-4-8' }, target, workspace, 'claude');
  } else if (state !== 'unverified') {
    host.otherChats.set(target, { ...host.chatRead, orcaSessionId: target });
    chatProfile({ model: profile.model, effort: profile.effort, ...profile.options,
      ...(state === 'profile mismatch' && { serviceTier: 'default' }) }, target);
  }
  if (state === 'unavailable') host.sendHelp = undefined;

  expect((await startup('--ade', 'orca')).orcaPlan?.supervisorContact).toContain(expected);
  expect(await invoke(['startup', '--ade', 'orca'], 'text')).toContain(expected);
  const briefing = await invoke(['briefing', '--role', role], 'text');
  expect(briefing).toContain(expected);
  if (state === 'profile mismatch') {
    expect(briefing).not.toContain(send);
    expect((await startup('--ade', 'orca')).orcaPlan?.supervisorContact).not.toContain(send);
  }
  if (expected === send) expect(briefing).toContain("agent read 'orca_session_id:supervisor-chat' --environment local --json");
  expect(briefing).toContain('Read published verb results with i247 task-status');
  expect(briefing).not.toContain('T3 completion events');
  expect(vi.mocked(probe).mock.calls.filter(([command, args]) => command === orca && args[1] === 'send'))
    .toEqual(expect.arrayContaining([[orca, ['agent', 'send', '--environment', 'local', '--help'], expect.anything(), expect.anything()]]));
  expect(vi.mocked(probe).mock.calls.some(([command, args]) => command === orca && args[1] === 'send' && !args.includes('--help'))).toBe(false);
});

it('preserves the coordinator briefing route for T3', async () => {
  const config = prepare();
  caller('t3');
  registerBinding(config, supervisor, 'supervisor-thread', 'controlled T3 receipt');
  const briefing = await invoke(['briefing', '--role', role], 'text');
  expect(briefing).toContain('Contact supervisor via t3_thread_send for supervisor-thread.');
  expect(briefing).toContain('T3 completion events and task-status');
});

it('reports verified readback without a send invocation in explicit Orca planning', async () => {
  const config = prepare();
  caller();
  registerBinding(config, supervisor, sessionId, 'controlled Orca receipt', undefined,
    { backend: 'orca', sessionId, surface: 'chat' });
  host.otherChats.set(sessionId, { ...host.chatRead, orcaSessionId: sessionId });
  chatProfile({ model: profile.model, effort: profile.effort, ...profile.options }, sessionId);
  expect((await startup('--ade', 'orca')).orcaPlan?.supervisorContact).toContain('Rerun from the live Orca coordinator chat');
});

it('identifies a missing supervising role', async () => {
  prepare();
  updateStartupConfig(config => { config.roles[supervisor].permissions = ['github.update']; });
  expect(await invoke(['briefing', '--role', role], 'text')).toContain('Configure a supervising role');
});

it('uses the registered supervisor chat despite a conflicting timer reuse chat', async () => {
  const config = prepare();
  const store = coreStore(config);
  registerBinding(config, supervisor, sessionId, 'controlled Orca receipt', undefined,
    { backend: 'orca', sessionId, surface: 'chat' });
  updateStartupConfig(current => {
    const tick = current.scheduling!.schedules.tick;
    current.scheduling!.schedules.tick = { ...tick, backend: 'ade', enabled: true, owner: supervisor, timing: { kind: 'interval', intervalSeconds: 300 }, audience: [supervisor], contents: { kind: 'prompt', prompt: 'Check the board.' } };
  });
  host.otherChats.set(sessionId, { ...host.chatRead, orcaSessionId: sessionId });
  chatProfile({ model: profile.model, effort: profile.effort, ...profile.options }, sessionId);
  host.timers = [{ id: timerId, name: `i247:${store.read()!.installation.id}:${supervisor}` }];
  host.runs = [completeRun('manual')];

  const before = store.read();
  const report = await startup('--ade', 'orca');
  expect(report.orcaPlan?.supervisorContact).toContain(send);
  expect(report.orcaPlan?.roles.find(row => row.role === supervisor)?.next).toContain('Reconcile the existing run and reuse chat');
  const calls = vi.mocked(probe).mock.calls.length;
  expect(await invoke(['briefing', '--role', role], 'text')).toContain(send);
  const nativeCalls = vi.mocked(probe).mock.calls.filter(([command]) => command === orca);
  expect(vi.mocked(probe).mock.calls.slice(calls).some(([, args]) => args[0] === 'automations')).toBe(false);
  expect(nativeCalls.some(([, args]) => ['send', 'edit', 'create', 'run'].includes(args[1]) && !args.includes('--help'))).toBe(false);
  expect(store.read()).toEqual(before);
});

it('withholds direct contact when a second standing role owns the supervisor chat', async () => {
  prepare();
  const peer = 'observer';
  updateStartupConfig(config => {
    config.roles[peer] = { ...config.roles[role], permissions: ['github.update'] };
    config.topology = { ...config.topology, actors: { ...config.topology.actors, [peer]: { placement: 'standalone' } } };
  });
  const config = loadConfig(fixture.path);
  for (const [key, id] of [[supervisor, sessionId], [peer, sessionId], [role, 'caller-chat']]) {
    registerBinding(config, key, id, 'controlled Orca receipt', undefined, { backend: 'orca', sessionId: id, surface: 'chat' });
    host.otherChats.set(id, { ...host.chatRead, orcaSessionId: id });
    chatProfile({ model: profile.model, effort: profile.effort, ...profile.options }, id);
  }

  const expected = 'Roles supervisor and observer resolve to the same Orca chat.';
  const report = await startup('--ade', 'orca');
  expect(report.orcaPlan?.supervisorContact).toContain(expected);
  expect(report.orcaPlan?.supervisorContact).not.toContain(send);
  const briefing = await invoke(['briefing', '--role', role], 'text');
  expect(briefing).toContain(expected);
  expect(briefing).not.toContain(send);
});

it('withholds direct contact for a supervisor registered as a terminal', async () => {
  const config = prepare();
  registerBinding(config, supervisor, sessionId, 'controlled Orca receipt', undefined,
    { backend: 'orca', sessionId, surface: 'terminal' });

  const report = await startup('--ade', 'orca');
  const briefing = await invoke(['briefing', '--role', role], 'text');
  for (const output of [report.orcaPlan?.supervisorContact, briefing]) {
    expect(output).toContain('registered Orca supervisor chat for supervisor is unverified');
    expect(output).not.toContain(send);
  }
});
