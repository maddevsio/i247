import '../../fixtures/onboarding/startup-mocks.js';
import * as files from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../../src/config/file.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { probe } from '../../../src/onboarding/process.js';
import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { projectedThread, reply } from '../../fixtures/runtime/t3-transport.js';
import { caller, chatProfile, configure, fixture, host, invoke, orca, profile, role, session, startup, updateStartupConfig, workspace } from '../../fixtures/onboarding/startup-native.js';

vi.mock('node:fs', { spy: true });

const peer = 'supervisor';

function addPeer() {
  updateStartupConfig(config => ({
    ...config, startupReport: true,
    roles: { ...config.roles, [peer]: config.roles[role], reviewer: config.roles[role] },
    topology: { ...config.topology, actors: { ...config.topology.actors,
      [peer]: { placement: 'standalone' }, reviewer: { placement: 'delegate', parent: role } } },
  }));
}

function bindRole() {
  registerBinding(loadConfig(fixture.path), role, session, 'verified host fixture', undefined,
    { backend: 'orca', surface: 'chat', sessionId: session });
  chatProfile({ model: profile.model, effort: profile.effort, serviceTier: profile.options.serviceTier });
}

function receipts(prompt: string) {
  return prompt.match(/i247 (?:briefing|counterparts) [a-f0-9]{64}/g)?.join('\n') ?? '';
}

it('guides ordinary and timed standalones in one YAML without writing to the host', async () => {
  configure('ade');
  addPeer();
  host.launchHelp = '--surface --model --effort';
  host.models = { agent: profile.provider, models: [{ id: profile.model, efforts: [{ value: profile.effort }] }] };
  caller('orca');
  const result = await startup();
  expect(result).toMatchObject({
    selectedADE: 'orca', selectedConfig: fixture.path,
    nativeSchedules: [{ id: 'tick', effectiveBackend: 'orca' }, { id: 'digest', effectiveBackend: 'i247' }],
    orcaPlan: { caller: { backend: 'orca' }, roles: [
      { role, workspaceId: workspace, action: 'launch', next: asymmetric.stringContaining('automations create') },
      { role: peer, workspaceId: workspace, action: 'launch', prompt: asymmetric.stringContaining(`You are ${peer}`) },
    ], delegates: [{ role: 'reviewer', parent: role, profileEvidence: 'unknown' }] },
  });
  expect(result.orcaPlan?.roles[1].next).not.toContain('automations create');
  const hostCalls = vi.mocked(probe).mock.calls.filter(([command]) => command === orca).map(([, args]) => args);
  expect(hostCalls).toEqual([
    ['status', '--environment', 'local', '--json'], ['agent', 'send', '--environment', 'local', '--help'],
    ['status', '--environment', 'local', '--json'], ['worktree', 'list', '--environment', 'local', '--json'],
    ['automations', 'list', '--environment', 'local', '--json'], ['automations', 'create', '--environment', 'local', '--help'], ['worktree', 'list', '--environment', 'local', '--json'],
    ['agent', 'list', '--worktree', `id:${workspace}`, '--environment', 'local', '--json'],
    ['agent', 'launch', '--environment', 'local', '--help'],
    ['agent', 'models', '--agent', profile.provider, '--worktree', `id:${workspace}`, '--environment', 'local', '--json'],
  ]);
});

it.each([undefined, '--workspace Existing workspace'])('uses UI guidance when create flags are unverified (%s)', async help => {
  configure('ade');
  host.createHelp = help;
  const result = await startup('--ade', 'orca');
  expect(result.next).toContain('create one disabled, non-bot automation');
  expect(result.next).toContain('use the Orca UI if it offers this operation');
  expect(result.next).not.toContain('automations create --environment');
});

it('guides ordinary startup with no schedules and refuses missing or ambiguous workspace observations', async () => {
  host.launchHelp = '--surface --model --effort';
  host.models = { agent: 'codex', models: [{ id: 'configured', efforts: [] }] };
  updateStartupConfig(config => { delete config.profiles.worker.effort; });
  const result = await startup('--ade', 'orca');
  expect(result).toMatchObject({ planningHost: { caller: { backend: null } }, nativeSchedules: [],
    orcaPlan: { retry: asymmetric.stringContaining('--ade orca'), roles: [{ action: 'launch' }] } });
  expect(result.next).toContain("'--model' 'configured' '--prompt'");
  host.models = { agent: 'codex', models: [] };
  expect((await startup('--ade', 'orca')).next).toContain('did not confirm codex/configured.');
  const local = { id: workspace, path: fixture.root, hostId: 'local', isArchived: false, isBare: false };
  host.worktrees = { truncated: false, worktrees: [local, { ...local, id: 'second' }] };
  expect((await startup('--ade', 'orca')).next).toContain('Multiple local Orca workspaces');
  host.worktrees = undefined;
  expect((await startup('--ade', 'orca')).next).toContain('complete local Orca worktree readback');
});

it('keeps explicit bot timer routing and verifies counterparts from the selected installation', async () => {
  configure('orca');
  addPeer();
  bindRole();
  const inspect = async () => (await startup('--ade', 'orca')).orcaPlan!.roles[0];
  const pending = await inspect();
  expect(pending.scheduleOwner).toContain('exact bound bot chat, schedule apply');
  expect(pending.prompt).toContain(`${peer}: binding pending`);
  expect(pending.prompt).toContain('--check-startup');
  expect(pending.next).toContain('first-turn briefing');
  host.briefing = receipts(pending.prompt!);
  expect((await inspect()).next).toContain('Verify the missing standalone bindings');
  registerBinding(loadConfig(fixture.path), peer, 'verified-t3-peer', 'fixture T3 receipt');
  reply.thread = id => Response.json({ projection: { thread: projectedThread(id) } });
  host.chatReply = { kind: 'chat', orcaSessionId: session, entries: [{ role: 'assistant' }, { role: 'assistant', text: host.briefing }] };
  const counterpart = await inspect();
  expect(counterpart.prompt).toContain(`${peer}: t3 verified-t3-peer`);
  expect(counterpart.next).toContain('Send the counterpart verification prompt');
  host.chatReply = undefined;
  host.briefing += '\n' + receipts(counterpart.prompt!);
  expect(await inspect()).toMatchObject({ briefing: true, counterparts: true, action: 'reuse' });
  expect(await invoke(['startup', '--ade', 'orca'], 'text')).toContain('exact bound bot chat, schedule apply');
  reply.thread = () => new Response(null, { status: 404 });
  expect((await startup('--ade', 'orca')).next).toContain('Preserve the existing T3 binding');
  registerBinding(loadConfig(fixture.path), peer, session, 'conflicting receipt', undefined,
    { backend: 'orca', surface: 'chat', sessionId: session });
  expect((await startup('--ade', 'orca')).next).toContain('same session or automation');
});

it('preserves a stale binding and requires an identified installed launcher', async () => {
  bindRole();
  coreStore(fixture.config).update((state, persist) => {
    state!.bindings[role].status = 'stale';
    persist(state!);
  });
  expect((await startup('--ade', 'orca')).next).toContain('stale or conflicting');
  vi.stubEnv('I247_INVOKED_LAUNCHER', undefined);
  expect((await startup('--ade', 'orca')).next).toContain('through the installed i247 launcher');
});

it('preserves a terminal binding and explicit selectors when runtime readback is unavailable', async () => {
  const config = loadConfig(fixture.path);
  registerBinding(config, role, 'recorded-terminal', 'verified terminal', undefined,
    { backend: 'orca', surface: 'terminal', sessionId: 'recorded-terminal' });
  expect((await startup('--ade', 'orca')).next).toContain('recorded-terminal');
  const read = vi.mocked(probe);
  const fallback = read.getMockImplementation()!;
  read.mockImplementation((command, ...args) => command === orca ? undefined : fallback(command, ...args));
  const offline = await startup('--ade', 'orca', '--override-config-ade');
  expect(offline).toMatchObject({ step: 'ade-runtime', next: asymmetric.stringContaining('--override-config-ade') });
  expect(offline.next).toContain(fixture.path);
});

it('rejects the removed option before probing the host', async () => {
  caller('orca');
  await expect(startup('--orca-plan', '/unused.json')).rejects.toThrow("Unknown option '--orca-plan'");
  expect(probe).not.toHaveBeenCalled();
});

it.each([
  { platform: 'darwin', source: 'PATH', name: 'orca' },
  { platform: 'darwin', source: 'bundle', name: 'orca' },
  { platform: 'darwin', source: 'override', name: 'orca' },
  { platform: 'linux', source: 'PATH', name: 'orca-ide' },
  { platform: 'linux', source: 'missing', name: 'orca' },
  { platform: 'darwin', source: 'offline', name: 'orca' },
] as const)('uses the Orca CLI from $source on $platform through startup', async ({ platform, source, name }) => {
  const bin = join(fixture.root, 'path-bin');
  const onPath = join(bin, name);
  const bundle = '/Applications/Orca.app/Contents/Resources/bin/orca';
  files.mkdirSync(bin);
  if (source !== 'bundle') files.writeFileSync(onPath, '', { mode: 0o755 });
  vi.stubEnv('PATH', bin);
  vi.stubEnv('XDG_CONFIG_HOME', fixture.root);
  vi.stubEnv('ORCA_CLI_COMMAND', source === 'override' ? orca : undefined);
  const platformProperty = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...platformProperty, value: platform });
  const { accessSync, statSync } = await vi.importActual<typeof files>('node:fs');
  const accessSpy = vi.spyOn(files, 'accessSync').mockImplementation((path, mode) =>
    accessSync(path === bundle ? orca : path, mode));
  const statSpy = vi.spyOn(files, 'statSync').mockImplementation(((path: string) =>
    statSync(path === bundle ? orca : path)) as typeof statSync);
  let command = onPath;
  if (source === 'override') command = orca;
  if (source === 'bundle') command = bundle;
  const read = vi.mocked(probe);
  const observe = read.getMockImplementation()!;
  read.mockImplementation((exe, args, ...rest) => {
    if (source === 'offline' && exe === command) return undefined;
    return observe(exe === command ? orca : exe, args, ...rest);
  });
  try {
    host.launchHelp = '--surface --model --effort';
    host.models = { agent: profile.provider, models: [{ id: 'configured', efforts: [{ value: 'high' }] }] };
    const output = await invoke(['startup', '--ade', 'orca'], 'text');
    if (source === 'missing' || source === 'offline') {
      expect(output).toContain('runtime: unknown');
      expect(output).toContain(source === 'missing' ? 'CLI is unavailable' : 'readiness could not be verified');
      if (source === 'missing') expect(read.mock.calls.every(([exe]) => exe !== onPath)).toBe(true);
    } else {
      expect(output).toContain('runtime: ready');
      expect(output).toContain(`'${command}' agent launch`);
      expect(read).toHaveBeenCalledWith(command, ['status', '--environment', 'local', '--json'], expect.any(String), 3000);
    }
  } finally {
    Object.defineProperty(process, 'platform', platformProperty);
    accessSpy.mockRestore();
    statSpy.mockRestore();
  }
});
