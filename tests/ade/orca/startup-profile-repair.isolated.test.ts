import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { coreStore } from '../../../src/config/state/core-store.js';
import {
  chatProfile, completeRun, configure, discoveryPrompt, fixture, host, invoke, profile, recordDiscovery, role, session, startup, timerId, updateStartupConfig, workspace,
} from '../../fixtures/onboarding/startup-native.js';

const desired = { model: profile.model, effort: profile.effort, serviceTier: profile.options.serviceTier };
const prior = { model: 'gpt-6.1-sol', effort: 'medium', serviceTier: 'standard' };
const catalog = { agent: 'codex', listedModelIds: [desired.model], models: [{
  id: desired.model, efforts: [{ value: desired.effort }], serviceTiers: [{ value: desired.serviceTier }],
}] };
const flags = ['--ade', 'orca'];
const cliArgs = ['--environment', 'local', '--json'];

async function timed() {
  configure('ade');
  recordDiscovery(discoveryPrompt((await startup(...flags)).next));
  const installation = coreStore(fixture.config).read()!.installation.id;
  host.timers = [{ id: timerId, name: 'i247:' + installation + ':' + role }];
  host.runs = [completeRun('manual')];
  chatProfile(prior);
}

function commands(next: string) {
  const lines = next.split('\n');
  const start = lines.findIndex(line => line.startsWith('node - '));
  const command = lines[start].match(/^node - '(.+)' <<'NODE' && (.+)$/)!;
  const end = lines.indexOf('NODE', start);
  return { target: command[1].replaceAll("'\\''", "'"), retry: command[2], script: lines.slice(start + 1, end).join('\n') };
}

const envelope = (result: unknown) => ({ ok: true, _meta: { runtimeId: 'local-runtime' }, result });

function mockCli(plan: Awaited<ReturnType<typeof startup>>, runtime: object) {
  const profileReadback = { accepted: true };
  const chat = { ...host.chatRead!, places: [{ kind: 'chat', hostId: 'local', agent: 'codex', worktreeId: workspace, state: 'done' }] };
  const publicCatalog = envelope({ agent: catalog.agent, models: catalog.models });
  const execFileSync = vi.fn((file: string, args: string[]) => {
    if (file === 'bash') {
      const orcaPlan = plan.orcaPlan!;
      const action = profileReadback.accepted ? 'bind' : 'reconcile';
      return JSON.stringify({ ...plan, orcaPlan: { ...orcaPlan, roles: orcaPlan.roles.map(row => ({ ...row, action })) } });
    }
    expect(args.slice(-3)).toEqual(cliArgs);
    if (args[0] === 'agent' && args[1] === 'models') {
      expect(args).toEqual(['agent', 'models', '--agent', 'codex', '--worktree', 'id:' + workspace, ...cliArgs]);
      return JSON.stringify(publicCatalog);
    }
    const byCommand: Record<string, unknown> = {
      status: { app: { running: true, pid: 42 }, runtime },
      agent: chat,
      automations: { automation: host.readback },
    };
    return JSON.stringify(envelope(byCommand[args[0]]));
  });
  return { chat, execFileSync, publicCatalog, profileReadback };
}

function controlled(plan: Awaited<ReturnType<typeof startup>>, options = prior) {
  const { target, script } = commands(plan.next);
  const state = {
    runtime: { reachable: true, appVersion: '1.4.312' as string | undefined, runtimeId: 'local-runtime' },
    record: { provider: 'codex', sessionId: session, location: { workspaceId: workspace, executionHostId: 'local' },
      lease: { runtimeKind: 'native', runtimeFence: 14 }, options: { ...options } },
    missingClient: false, missingOptions: false, rpcRuntimeId: 'local-runtime', refusal: '', skipPersistence: '', options: catalog as object,
  };
  const { chat, execFileSync, publicCatalog, profileReadback } = mockCli(plan, state.runtime);
  const update = vi.fn(({ key, value }: { key: keyof typeof desired; value: string }) => {
    if (key === state.refusal) return { ok: false };
    if (key !== state.skipPersistence) state.record.options[key] = value;
    return { ok: true };
  });
  const call = vi.fn(async (method: string, params: object, options: { requestSelection: {
    paramsForStatus: (status: object) => object;
  } }) => {
    expect(options.requestSelection.paramsForStatus({ runtimeId: state.rpcRuntimeId })).toBe(params);
    if (method === 'agentSession.setOption') return envelope(update(params as Parameters<typeof update>[0]));
    expect(params).toEqual({ sessionId: session });
    if (method === 'agentSession.options' && state.missingOptions) {
      throw Object.assign(new Error('method missing'), { code: 'method_not_found' });
    }
    return envelope(method === 'agentSession.options' ? { current: { ...state.record.options, confirmed: Object.keys(state.record.options) }, ...state.options } : { owner: 'native', phase: 'idle' });
  });
  const modules = {
    'node:child_process': { execFileSync },
    'node:crypto': { randomUUID: () => 'uuid' },
    'node:fs': { realpathSync: (path: string) => { expect(path).toBe('/proc/42/exe'); return '/orca/orca-ide'; } },
    'node:os': { homedir: () => '/fixture-home' },
    'node:path': posix,
    'node:util': { isDeepStrictEqual: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) },
    'node:sqlite': { DatabaseSync: class {
      prepare() { return { get: (id: string) => ({ record_json: JSON.stringify(id === session ? state.record : null) }) }; }
      close() {}
    } },
    '/orca/resources/app.asar.unpacked/out/cli/runtime/client.js': { RuntimeClient: class { call = call; } },
    '/orca/resources/app.asar.unpacked/out/shared/agent-session/lifecycle/operations/structured-agent-session-mutation.js': {
      createStructuredAgentSessionOperationId: (uuid: () => string) => uuid(),
      structuredAgentSessionPayloadFingerprint: JSON.stringify,
    },
  };
  const log = vi.fn();
  const error = vi.fn();
  const warn = vi.fn();
  const proc = { argv: ['node', '-', target], platform: 'linux', env: {}, exitCode: 0 };
  function load(name: keyof typeof modules) {
    if (state.missingClient && name.endsWith('/client.js')) throw new Error('module missing');
    return modules[name];
  }
  const execute = () => runInNewContext(script, {
    process: proc, console: { log, error, warn }, require: load,
  }) as Promise<void>;
  return { state, chat, call, update, log, error, warn, proc, execute, execFileSync, publicCatalog, profileReadback };
}

it.each(['1.4.311', '1.4.312', '1.4.316', undefined, 'dev'])('repairs the chat profile with version %s', async version => {
  await timed();
  const h = controlled(await startup(...flags));
  h.state.runtime.appVersion = version;
  await h.execute();
  const warnings = version === '1.4.311'
    ? [['Warning: Orca Desktop 1.4.311 is below the compatibility baseline of 1.4.312. Continuing with runtime checks.']]
    : [];
  expect(h.warn.mock.calls).toEqual(warnings);
  expect(h.error).not.toHaveBeenCalled();
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ sessionId: session, provider: 'codex', ...desired }));
});

it.each([undefined, 'default'])('repairs effort at normal Speed with configured Speed %s', async serviceTier => {
  await timed();
  updateStartupConfig(config => {
    config.profiles.worker = { provider: profile.provider, model: profile.model, effort: 'medium',
      ...(serviceTier && { options: { serviceTier } }) };
  });
  const stored = { model: profile.model, effort: 'xhigh', serviceTier: 'default' };
  chatProfile(stored);
  const h = controlled(await startup(...flags), stored);
  h.state.runtime.appVersion = '1.4.316';
  h.state.options = { ...catalog, models: [{ ...catalog.models[0], efforts: [{ value: 'medium' }] }] };
  await h.execute();
  expect(h.error).not.toHaveBeenCalled();
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['effort']);
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    sessionId: session, provider: profile.provider, ...stored, effort: 'medium',
  }));
  expect(host.readback.enabled).toBe(false);
  chatProfile(h.state.record.options);
  expect((await startup(...flags)).orcaPlan?.roles[0]).toMatchObject({ action: 'bind' });
});

it('launches an ordinary native chat with catalog model and effort even when YAML requests Speed', async () => {
  configure('ade', false);
  host.launchHelp = '--surface --model --effort';
  host.models = catalog;
  const plan = await startup(...flags);
  expect(plan.next).toContain("'--model' 'gpt-6.2-sol' '--effort' 'low'");
  host.orcaAgents = { truncated: false, agents: [{ kind: 'chat', agent: 'codex', orcaSessionId: session, worktreeId: workspace }] };
  host.chatReply = { kind: 'chat', orcaSessionId: session, entries: [{ role: 'user', text: plan.orcaPlan!.roles[0].prompt }] };
  const standard = { ...desired, serviceTier: 'standard' };
  chatProfile(standard);
  const h = controlled(await startup(...flags), standard);
  h.state.options = { models: catalog.models };
  await h.execute();
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['serviceTier']);
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ sessionId: session, provider: 'codex', ...desired }));
  expect(h.error).not.toHaveBeenCalled();
  host.orcaAgents = { truncated: false, agents: [] };
  host.models = { ...catalog, models: [{ ...catalog.models[0], efforts: [] }] };
  expect((await startup(...flags)).next).toContain('did not confirm codex/gpt-6.2-sol/low');
  host.models = { ...catalog, models: [{ id: 'another-model', efforts: [] }] };
  expect((await startup(...flags)).next).toContain('did not confirm codex/gpt-6.2-sol/low');
  host.models = undefined;
  expect((await startup(...flags)).next).toContain('did not confirm codex/gpt-6.2-sol/low');
  host.launchHelp = '--surface --model';
  expect((await startup(...flags)).next).toContain('model and effort is unavailable');
  host.launchHelp = '--surface --effort';
  expect((await startup(...flags)).next).toContain('model and effort is unavailable');
});

it.each([false, true])('repairs the disabled timer chat from stored values (sparse catalog: %s)', async sparse => {
  await timed();
  host.runs = [{ ...completeRun('manual'), options: desired }];
  const plan = await startup(...flags);
  expect(plan.next).toContain('Keep automation ' + timerId + ' disabled');
  expect(plan.next).toContain(JSON.stringify(prior.model));
  expect(commands(plan.next).retry).toBe(plan.orcaPlan!.retry);
  expect((await invoke(['startup', ...flags], 'text')).match(/node - /g)).toHaveLength(1);
  const h = controlled(plan);
  if (sparse) h.state.options = { ...catalog, models: [{ id: desired.model }] };
  await h.execute();
  expect(h.update.mock.calls).toEqual(Object.entries(desired).map(([key, value]) => [{
    key, value, envelope: {
      sessionId: session, expectedRuntimeFence: 14, clientOperationId: 'uuid',
      payloadFingerprint: JSON.stringify({ method: 'agentSession.setOption', sessionId: session, fields: { key, value } }),
    },
  }]));
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ sessionId: session, provider: 'codex', ...desired }));
  expect(h.execFileSync.mock.calls.some(([, args]) => args[1] === 'models')).toBe(sparse);
  expect(host.readback.enabled).toBe(false);
  expect((await startup(...flags)).next).toContain('Persist the configured profile');
  chatProfile(h.state.record.options);
  expect((await startup(...flags)).next).toContain('state bind');
});

function expectRefused(h: ReturnType<typeof controlled>, reason: string) {
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining(reason));
  expect(h.error).toHaveBeenCalledWith(expect.stringMatching(/Preserve the YAML.*Keep the timer disabled/));
  expect(h.log).not.toHaveBeenCalled();
  expect(h.proc.exitCode).toBe(1);
}

it.each([
  ['changed RPC runtime', h => { h.state.rpcRuntimeId = 'other-runtime'; }, 'changed before the native request'],
  ['wrong target', h => { h.chat.places[0].worktreeId = 'other'; }, 'exact local Orca chat'],
  ['enabled timer', h => {
    h.state.options = { models: [{ id: desired.model }] };
    host.readback.enabled = true;
  }, 'must still be disabled'],
  ['unreachable runtime', h => { h.state.runtime.reachable = false; }, 'reachable local Orca runtime'],
  ['missing bundled client', h => { h.state.missingClient = true; }, 'bundled Orca profile repair client is unavailable'],
  ['missing native option RPC', h => { h.state.missingOptions = true; }, 'agentSession.options is unavailable'],
  ['unavailable workspace catalog', h => {
    h.state.options = {};
    h.publicCatalog.ok = false;
  }, 'workspace catalog is unavailable'],
  ['wrong workspace catalog runtime', h => {
    h.state.options = {};
    h.publicCatalog._meta.runtimeId = 'other-runtime';
  }, 'workspace catalog did not confirm the verified runtime'],
  ['wrong workspace catalog provider', h => {
    h.state.options = {};
    h.publicCatalog.result = { agent: 'claude', models: catalog.models };
  }, 'workspace catalog did not confirm provider codex'],
  ['missing workspace model', h => {
    h.state.options = { ...catalog, listedModelIds: [] };
  }, 'model evidence conflicts'],
  ['missing effort capability', h => {
    h.state.record.options.model = desired.model;
    h.state.options = { ...catalog, models: [{ ...catalog.models[0], efforts: [] }] };
    h.publicCatalog.result = { agent: 'codex', models: [{ id: desired.model }] };
  }, 'Effective effort is pending confirmation'],
  ['missing Speed capability', h => {
    Object.assign(h.state.record.options, { model: desired.model, effort: desired.effort });
    h.state.options = { ...catalog, models: [{ ...catalog.models[0], serviceTiers: [] }] };
    h.publicCatalog.result = { agent: 'codex', models: [{ ...catalog.models[0], serviceTiers: [] }] };
  }, 'Effective serviceTier is pending confirmation'],
] satisfies [string, (h: ReturnType<typeof controlled>) => void, string][])('refuses %s before a write', async (_name, change, reason) => {
  await timed();
  const h = controlled(await startup(...flags));
  change(h);
  await h.execute();
  expectRefused(h, reason);
  expect(h.update).not.toHaveBeenCalled();
});

it('sets the advertised model before effort becomes available in the disabled chat', async () => {
  await timed();
  const h = controlled(await startup(...flags), { ...prior, serviceTier: desired.serviceTier });
  h.state.options = { ...catalog, models: [{ id: desired.model }] };
  h.publicCatalog.ok = false;
  await h.execute();
  expectRefused(h, 'Effective effort is pending confirmation');
  expect(h.call.mock.calls.map(([method]) => method)).toEqual([
    'agentSession.options', 'agentSession.handoffStatus', 'agentSession.setOption', 'agentSession.options',
  ]);
  expect(host.readback.enabled).toBe(false);
  h.state.options = { models: catalog.models, current: { ...desired, effort: prior.effort, confirmed: ['model'] } };
  await h.execute();
  expectRefused(h, 'Effective effort is pending confirmation');
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['model', 'effort']);
  await h.execute();
  h.state.options = { models: catalog.models, current: { ...desired, confirmed: ['model', 'effort', 'serviceTier'] } };
  h.profileReadback.accepted = false;
  await h.execute();
  expectRefused(h, 'Startup has not verified the effective profile');
  h.profileReadback.accepted = true;
  await h.execute();
  expect(h.update).toHaveBeenCalledTimes(2);
  expect(h.log).toHaveBeenCalledOnce();
});

it('refuses a stale displayed plan when a peer holds the chat only as a recorded session', async () => {
  await timed();
  const plan = await startup(...flags);
  const rows = plan.orcaPlan!.roles;
  const h = controlled(plan);
  rows.push({ ...rows[0], role: 'peer', session: undefined, automationId: undefined, recordedSession: rows[0].session });
  await h.execute();
  expectRefused(h, 'exclusive ownership');
  expect(h.call).not.toHaveBeenCalled();
});

it('stops on refusal and missing stored readback and resumes from persisted differences', async () => {
  await timed();
  const h = controlled(await startup(...flags));
  h.state.refusal = 'effort';
  await h.execute();
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['model', 'effort']);
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('persisting effort'));
  h.update.mockClear();
  h.state.refusal = '';
  h.state.skipPersistence = 'serviceTier';
  await h.execute();
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['effort', 'serviceTier']);
  expect(h.error).toHaveBeenLastCalledWith(expect.stringContaining('persisting serviceTier'));
  expect(h.log).not.toHaveBeenCalled();
  h.update.mockClear();
  h.state.skipPersistence = '';
  await h.execute();
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['serviceTier']);
  expect(h.log).toHaveBeenCalledOnce();
  host.readback.enabled = true;
  expect((await startup(...flags)).next).toContain('disabled automation');
});
