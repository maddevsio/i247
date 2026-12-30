import './mocks.js';
import { adeCapacity } from '../../../src/capacity/ade-snapshot.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { orcaExecutable } from '../../../src/ade/orca/executable.js';
import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { orcaProfileModels } from '../../fixtures/config-fixture.js';
import { check, fixture, github } from './fixture.js';

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawnSync: vi.fn(),
}));
vi.mock('../../../src/ade/orca/executable.js', () => ({ orcaExecutable: vi.fn(() => 'controlled-orca') }));

const installed = { ok: true, result: { agents: [{ id: 'gemini', name: 'Gemini', default: false }] } };
const unsupported = { ok: false, error: {
  code: 'capability_unsupported', message: 'Agent gemini does not support --model at launch.',
} };

function commandResponse(body: unknown, status: number | null = 0) {
  const stdout = typeof body === 'string' ? body : JSON.stringify(body);
  return { status, stdout, stderr: '', signal: null, pid: 1, output: [null, stdout, ''] };
}

type Native = { root: string; provider: string; options: unknown; failedRead?: boolean };
function orca(inventory: ReturnType<typeof commandResponse>, model = commandResponse(unsupported, 1), native?: Native) {
  vi.stubEnv('T3CODE_THREAD_ID', '');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'fixture-orca');
  vi.mocked(spawnSync).mockImplementation((command, args) => {
    if (command === process.execPath && native) return commandResponse(native.options);
    expect(command).toBe('controlled-orca');
    switch ((args ?? []).slice(0, 2).join(' ')) {
      case 'status --environment': return commandResponse({ ok: true, result: {
        app: { running: true, pid: 42 }, runtime: { state: 'ready', reachable: true, runtimeId: 'fixture-runtime' }, caller: { live: true, orcaSessionId: 'fixture-orca' },
      } });
      case 'agent send': return commandResponse('');
      case 'agent installed': return inventory;
      case 'agent models': return model;
      case 'worktree list': return commandResponse({ ok: true, result: { truncated: false, worktrees: [
        { id: 'fixture-workspace', path: native?.root, hostId: 'local', isArchived: false, isBare: false },
      ] } });
      case 'agent show':
        if (native?.failedRead) throw new Error('Controlled local process error');
        return commandResponse({ ok: true, result: { kind: 'chat', orcaSessionId: 'fixture-orca', places: [
        { kind: 'chat', hostId: 'local', worktreeId: 'fixture-workspace', agent: native?.provider },
      ] } });
      default: throw new Error(`Unexpected controlled probe: ${args?.join(' ')}`);
    }
  });
}

function configured(provider = 'gemini') {
  const config = fixture();
  config.profiles.worker = { provider, model: 'gemini-4-hydrogen' };
  config.roles.implementer.profile = 'worker';
  config.roles.implementer.candidates = ['worker'];
  github(config);
  return config;
}

it('reports installed Gemini, explicit launch constraint and unknown quota through config check', async () => {
  const config = configured();
  orca(commandResponse(installed));
  const result: unknown = JSON.parse(await check(config));
  expect(result).toHaveProperty('bindings', expect.arrayContaining([
    expect.objectContaining({ path: 'roles.implementer.profile', status: 'unknown', reason: 'provider_unobserved' }),
    expect.objectContaining({ path: 'roles.implementer.profile', kind: 'quota', status: 'unknown', reason: 'quota_unavailable' }),
    expect.objectContaining({ path: 'roles.implementer.candidates[0]', reason: 'provider_unobserved', required: false }),
  ]));
  expect(process.exitCode).toBe(3);
  expect(vi.mocked(spawnSync).mock.calls.filter(([, args]) => args?.[1] === 'models')).toHaveLength(1);
  const output = await check(config, 'text');
  expect(output).toContain('Orca does not support selecting the configured model at launch.');
  expect(output).toContain('Verify the gemini CLI, account and effective model in the target ADE.');
});

it('reports a name absent from the complete inventory without probing its model', async () => {
  orca(commandResponse(installed));
  expect(await check(configured('gemnii'), 'text')).toContain('missing · provider_not_in_host_inventory');
  expect(process.exitCode).toBe(2);
  expect(vi.mocked(spawnSync).mock.calls.some(([, args]) => args?.[1] === 'models')).toBe(false);
});

it.each([
  commandResponse({ ...installed, result: { agents: [], truncated: true } }),
  commandResponse({ ok: true, result: {} }),
  commandResponse('malformed JSON'),
  commandResponse('', 1),
  commandResponse('', null),
  { ...commandResponse('', null), error: new Error('ETIMEDOUT') },
])('keeps incomplete or failed inventory uncertain (%j)', async response => {
  orca(response);
  const output = await check(configured(), 'text');
  expect(output).toContain('unknown · provider_inventory_unverified');
  expect(output).not.toContain('provider_not_in_host_inventory');
  expect(process.exitCode).toBe(3);
});

it.each([
  commandResponse({ ok: false, error: {
    code: 'capability_unsupported', message: 'The host model catalog does not support discovery for gemini.',
  } }, 1),
  commandResponse('', null),
])('keeps model selection uncertain on a failed model probe (%j)', async response => {
  orca(commandResponse(installed), response);
  const output = await check(configured(), 'text');
  expect(output).toContain('unknown · provider_unobserved');
  expect(output).toContain('Launch selection for the configured model is unverified.');
  expect(output).not.toContain('does not support selecting');
});

it('reports uncertainty outside an observed Orca caller', async () => {
  vi.stubEnv('T3CODE_THREAD_ID', '');
  vi.stubEnv('ORCA_AGENT_SESSION_ID', '');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
  expect(await check(configured(), 'text')).toContain('unknown · provider_inventory_unverified');
  expect(spawnSync).not.toHaveBeenCalled();
});

it('keeps standalone profile evidence unknown when only the provider CLI is observed', async () => {
  const config = configured();
  config.roles.supervisor.profile = 'worker';
  orca(commandResponse(installed));
  const output = await check(config, 'text');
  expect(output).toContain('unknown · provider_unobserved');
  expect(output).not.toContain('orca_standalone_route_unsupported');
  expect(output).toContain('Orca lists gemini as installed and enabled.');
});

it.each(Object.entries(orcaProfileModels))('checks the bound %s profile with model launch unavailable and quota unknown', async (provider, model) => {
  const config = configured(provider);
  config.profiles.worker.model = model;
  config.roles.supervisor.profile = 'worker';
  const store = coreStore(config);
  store.initialize();
  registerBinding(config, 'supervisor', 'fixture-orca', 'Controlled native receipt', undefined,
    { backend: 'orca', sessionId: 'fixture-orca', surface: 'chat' });
  const native = { root: config.root, provider, options: { current: { model, confirmed: ['model'] } }, failedRead: false };
  const inventory = { ok: true, result: { agents: [{ id: provider }] } };
  const refusal = { ...unsupported, error: { ...unsupported.error, message: `Agent ${provider} does not support --model at launch.` } };
  orca(commandResponse(inventory), commandResponse(refusal, 1), native);
  vi.mocked(adeCapacity).mockResolvedValue({ ade: 'orca', source: 'ade', status: 'available',
    reason: null, observed_at: null, freshness: 'unknown', cached: false, products: [] });
  const selectors = ['--ade', 'orca'];
  const report = await check(config, 'text', selectors);
  expect(report).toContain('roles.supervisor.profile (worker): confirmed · profile_available');
  expect(report).toContain('The exact Orca chat confirmed the configured effective profile.');
  expect(report).toContain('Quota unknown');
  native.options.current.confirmed = [];
  expect(await check(config, 'text', selectors)).toContain('roles.supervisor.profile (worker): unknown · profile_unverified');
  native.failedRead = true;
  await expect(check(config, 'text', selectors)).rejects.toThrow('Controlled local process error');
  native.failedRead = false;
  store.update((state, persist) => {
    state!.bindings.supervisor.status = 'stale';
    persist(state!);
  });
  expect(await check(config, 'text', selectors)).toContain('roles.supervisor.profile (worker): unknown · provider_unobserved');
});

it('keeps inventory uncertain if the executable disappears after caller verification', async () => {
  orca(commandResponse(installed));
  vi.mocked(orcaExecutable).mockReturnValueOnce('controlled-orca').mockReturnValueOnce(undefined);
  expect(await check(configured(), 'text')).toContain('unknown · provider_inventory_unverified');
  expect(vi.mocked(spawnSync).mock.calls.some(([, args]) => args?.[1] === 'installed')).toBe(false);
});
