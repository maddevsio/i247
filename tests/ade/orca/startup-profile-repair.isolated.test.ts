import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { coreStore } from '../../../src/config/state/core-store.js';
import {
  chatProfile, completeRun, configure, fixture, host, invoke, profile, role, session, startup, timerId, workspace,
} from '../../fixtures/onboarding/startup-native.js';

const desired = { model: profile.model, effort: profile.effort, serviceTier: profile.options.serviceTier };
const prior = { model: 'gpt-6.1-sol', effort: 'medium', serviceTier: 'standard' };
const catalog = { agent: 'codex', listedModelIds: [desired.model], models: [{
  id: desired.model, efforts: [{ value: desired.effort }], serviceTiers: [{ value: desired.serviceTier }],
}] };
const flags = ['--ade', 'orca'];
const cliArgs = ['--environment', 'local', '--json'];

function timed() {
  configure('ade');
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

function controlled(plan: Awaited<ReturnType<typeof startup>>, options = prior) {
  const { target, script } = commands(plan.next);
  const state = {
    runtime: { reachable: true, appVersion: '1.4.312', runtimeId: 'local-runtime' },
    record: { provider: 'codex', sessionId: session, location: { workspaceId: workspace, executionHostId: 'local' },
      lease: { runtimeKind: 'native', runtimeFence: 14 }, options: { ...options } },
    rpcRuntimeId: 'local-runtime', refusal: '', skipPersistence: '', options: catalog,
  };
  const chat = { ...host.chatRead!, places: [{ kind: 'chat', hostId: 'local', agent: 'codex', worktreeId: workspace, state: 'done' }] };
  const envelope = (result: unknown) => ({ ok: true, _meta: { runtimeId: 'local-runtime' }, result });
  const execFileSync = vi.fn((file: string, args: string[]) => {
    if (file === 'bash') return JSON.stringify(plan);
    expect(args.slice(-3)).toEqual(cliArgs);
    const byCommand: Record<string, unknown> = {
      status: { app: { running: true, pid: 42 }, runtime: state.runtime },
      agent: chat,
      automations: { automation: host.readback },
    };
    return JSON.stringify(envelope(byCommand[args[0]]));
  });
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
    return envelope(method === 'agentSession.options' ? state.options : { owner: 'native', phase: 'idle' });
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
  const proc = { argv: ['node', '-', target], platform: 'linux', env: {}, exitCode: 0 };
  const execute = () => runInNewContext(script, {
    process: proc, console: { log, error }, require: (name: keyof typeof modules) => modules[name],
  }) as Promise<void>;
  return { state, chat, call, update, log, error, proc, execute };
}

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
  await h.execute();
  expect(h.update.mock.calls.map(([params]) => params.key)).toEqual(['serviceTier']);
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

it('repairs the disabled timer chat in order and uses stored values instead of per-turn options', async () => {
  timed();
  host.runs = [{ ...completeRun('manual'), options: desired }];
  const plan = await startup(...flags);
  expect(plan.next).toContain('Keep automation ' + timerId + ' disabled');
  expect(plan.next).toContain(JSON.stringify(prior.model));
  expect(commands(plan.next).retry).toBe(plan.orcaPlan!.retry);
  expect((await invoke(['startup', ...flags], 'text')).match(/node - /g)).toHaveLength(1);
  const h = controlled(plan);
  await h.execute();
  expect(h.update.mock.calls).toEqual(Object.entries(desired).map(([key, value]) => [{
    key, value, envelope: {
      sessionId: session, expectedRuntimeFence: 14, clientOperationId: 'uuid',
      payloadFingerprint: JSON.stringify({ method: 'agentSession.setOption', sessionId: session, fields: { key, value } }),
    },
  }]));
  expect(h.log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ sessionId: session, provider: 'codex', ...desired }));
  expect(host.readback.enabled).toBe(false);
  expect((await startup(...flags)).next).toContain('Persist the configured profile');
  chatProfile(h.state.record.options);
  expect((await startup(...flags)).next).toContain('state bind');
});

it.each([
  ['unsupported runtime', (h: ReturnType<typeof controlled>) => { h.state.runtime.appVersion = '1.4.999'; }, 'requires local Orca'],
  ['changed RPC runtime', h => { h.state.rpcRuntimeId = 'other-runtime'; }, 'changed before the native request'],
  ['wrong target', (h: ReturnType<typeof controlled>) => { h.chat.places[0].worktreeId = 'other'; }, 'exact local Orca chat'],
  ['unavailable model catalog', (h: ReturnType<typeof controlled>) => { h.state.options = { ...catalog, listedModelIds: [] }; }, 'support for model'],
  ['enabled timer', () => { host.readback.enabled = true; }, 'must still be disabled'],
])('refuses %s before a write', async (_name, change, message) => {
  timed();
  const h = controlled(await startup(...flags));
  change(h);
  await h.execute();
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining(message));
  expect(h.update).not.toHaveBeenCalled();
  expect(h.proc.exitCode).toBe(1);
  if (_name === 'unsupported runtime') {
    expect(h.error).toHaveBeenCalledWith(expect.stringMatching(/native settings on this exact existing chat.*Preserve the YAML.*Keep the timer disabled/));
  }
});

it('stops on refusal and missing stored readback and resumes from persisted differences', async () => {
  timed();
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
  expect((await startup(...flags)).next).toContain('Disable automation');
});
