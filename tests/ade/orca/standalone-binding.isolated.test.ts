import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { coreStore } from '../../../src/config/state/core-store.js';
import { loadConfig } from '../../../src/config/file.js';
import { caller, chatProfile, configure, fixture, host, invoke, profile, role, session, startup, updateStartupConfig, workspace } from '../../fixtures/onboarding/startup-native.js';

type ChatObservation = { backend: string; sessionId: string; surface: string };

const claude = { provider: 'claude', model: 'claude-fable-5-2', effort: 'medium' };

function setup() {
  configure('ade', false);
  updateStartupConfig(config => { config.profiles.worker = claude; });
  host.chatRead = { kind: 'chat', orcaSessionId: session, places: [{ kind: 'chat', hostId: 'local', agent: 'claude', worktreeId: workspace }] };
  const bind = (observation: ChatObservation = { backend: 'orca', sessionId: session, surface: 'chat' }, target = role) =>
    invoke(['state', 'bind', '--role', role, '--session', session, '--key', target, '--value', session,
      '--text', 'Controlled native chat observation', '--placement', JSON.stringify({ kind: 'standalone', role: target, session: observation })]);
  return { bind, store: coreStore(loadConfig(fixture.path)) };
}

function saveProfile(model: string) {
  chatProfile({ model, effort: claude.effort });
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(join(fixture.root, 'agent-session-domain.db'));
  try {
    db.prepare("UPDATE agent_session_records SET record_json = json_set(record_json, '$.provider', ?) WHERE session_id = ?")
      .run(claude.provider, session);
  } finally { db.close(); }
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

it('keeps the legacy Codex bind gate without workspace inventory or saved profile metadata', async () => {
  const { bind, store } = setup();
  configure('ade', true);
  host.worktrees = undefined;
  host.chatRead = { kind: 'chat', orcaSessionId: session, places: [{ kind: 'chat', hostId: 'local', agent: 'codex' }] };
  await bind();
  const registered = store.read()?.bindings[role];
  expect(registered).toHaveProperty('session.sessionId', session);

  observeAgent('claude');
  await expect(bind()).rejects.toThrow('Orca chat unobserved or ambiguous');
  observeAgent('codex');
  host.chatRead = { ...host.chatRead, orcaSessionId: 'other-chat' };
  await expect(bind()).rejects.toThrow('Orca chat session mismatch');
  expect(store.read()?.bindings[role]).toEqual(registered);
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
  ['wrong provider', () => observeAgent(profile.provider), 'observed codex, configured claude'],
  ['foreign Git project', () => observeWorkspace(join(fixture.root, 'foreign'), '/foreign/.git'), 'its Git project'],
  ['wrong model', () => saveProfile('claude-other'), 'observed claude/claude-other, configured claude/claude-fable-5-2'],
  ['Claude Chat + Reuse timer', () => {
    configure('ade', true);
    updateStartupConfig(config => { config.profiles.worker = claude; });
  }, 'Workspace Automation Chat + Reuse requires Codex'],
  ['different chat ID', () => {
    host.chatRead = { ...host.chatRead, orcaSessionId: 'another-chat' };
  }, `Verify the exact local Orca chat ${session}`],
  ['missing exact chat profile', () => {}, 'observed unknown/unknown'],
  ['unsupported provider', () => {
    const provider = 'unverified-provider';
    updateStartupConfig(config => { config.profiles.worker = { ...claude, provider }; });
    observeAgent(provider);
  }, 'does not support provider unverified-provider'],
  ['terminal surface', () => {}, 'require a native chat', { backend: 'orca', sessionId: session, surface: 'terminal' }],
  ['unknown role', () => {}, 'requires a configured role: unknown-role', undefined, 'unknown-role'],
])('refuses %s before writing', async (_scenario, arrange, message, observation, target = role) => {
  const { bind, store } = setup();
  arrange();
  await expect(bind(observation, target)).rejects.toThrow(message);
  expect(store.read()?.bindings[target]).toBeUndefined();
});

it('guides an unbound Claude role to an existing chat', async () => {
  setup();
  const result = await startup('--ade', 'orca');
  expect(result.orcaPlan?.roles[0]).toMatchObject({ binding: false, action: 'reconcile' });
  expect(result.next).toContain('Choose an existing native Claude chat');
  expect(result.next).toContain('state bind');
});

it('keeps the startup refusal for a Claude Chat + Reuse timer', async () => {
  setup();
  configure('ade', true);
  updateStartupConfig(config => { config.profiles.worker = claude; });
  const result = await startup('--ade', 'orca');
  expect(result.orcaPlan?.roles[0]?.binding).toBe(false);
  expect(result.next).toContain('Unsupported route: the Orca Workspace Automation Chat + Reuse timer');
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
