import { orcaExecutable } from '../../../src/ade/orca/executable.js';
import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { check, fixture, github } from './fixture.js';

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawnSync: vi.fn(),
}));
vi.mock('../../../src/ade/orca/executable.js', () => ({ orcaExecutable: vi.fn(() => 'controlled-orca') }));
vi.mock('../../../src/github/process.js', () => ({ githubExec: vi.fn() }));
vi.mock('../../../src/capacity/native.js', () => ({ builtinCapacity: vi.fn() }));
vi.mock('../../../src/capacity/codex-account.js', () => ({ observeCodexAccount: vi.fn() }));

const installed = { ok: true, result: { agents: [{ id: 'gemini', name: 'Gemini', default: false }] } };
const unsupported = { ok: false, error: {
  code: 'capability_unsupported', message: 'Agent gemini does not support --model at launch.',
} };

function commandResponse(body: unknown, status: number | null = 0) {
  const stdout = typeof body === 'string' ? body : JSON.stringify(body);
  return { status, stdout, stderr: '', signal: null, pid: 1, output: [null, stdout, ''] };
}

function orca(inventory: ReturnType<typeof commandResponse>, model = commandResponse(unsupported, 1)) {
  vi.stubEnv('T3CODE_THREAD_ID', '');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', '');
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'fixture-orca');
  vi.mocked(spawnSync).mockImplementation((command, args) => {
    expect(command).toBe('controlled-orca');
    switch ((args ?? []).slice(0, 2).join(' ')) {
      case 'status --environment': return commandResponse({ ok: true, result: {
        runtime: { state: 'ready', reachable: true }, caller: { live: true, orcaSessionId: 'fixture-orca' },
      } });
      case 'agent send': return commandResponse('');
      case 'agent installed': return inventory;
      case 'agent models': return model;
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

it('keeps the standalone route refusal and the provider observation together', async () => {
  const config = configured();
  config.roles.supervisor.profile = 'worker';
  orca(commandResponse(installed));
  const output = await check(config, 'text');
  expect(output).toContain('incompatible · orca_standalone_route_unsupported');
  expect(output).toContain('Unsupported route: the ordinary Orca standalone chat route.');
  expect(output).toContain('Orca lists gemini as installed and enabled.');
});

it('keeps inventory uncertain if the executable disappears after caller verification', async () => {
  orca(commandResponse(installed));
  vi.mocked(orcaExecutable).mockReturnValueOnce('controlled-orca').mockReturnValueOnce(undefined);
  expect(await check(configured(), 'text')).toContain('unknown · provider_inventory_unverified');
  expect(vi.mocked(spawnSync).mock.calls.some(([, args]) => args?.[1] === 'installed')).toBe(false);
});
