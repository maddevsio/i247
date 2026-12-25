import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { throttleKey } from '../../src/throttle/runtime.js';
import { throttleStorePath } from '../../src/throttle/store.js';
import { expect, it, vi } from 'vitest';
import { config, directory, execute, external } from '../fixtures/capacity-command-fixture.js';
import { cli, orca, sense, t3 } from '../fixtures/sensors/capacity-selection.js';
import { quote } from '../../src/onboarding/process.js';
import * as github from '../../src/github/process.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { observeOrcaModelCatalog } from '../../src/ade/orca/agent-inventory.js';
import { readOrcaProviderUsage } from '../../src/ade/orca/provider-usage.js';
import * as projection from '../../src/ade/t3/thread-projection.js';
import { throttlePolicy } from '../fixtures/throttle-fixture.js';

vi.mock('node:child_process', { spy: true });

it('preserves an explicit source failure and requires a readable source in ordinary Bash', async () => {
  t3().mockRejectedValue(new Error('unavailable'));
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'unverified-terminal-handle');
  expect(await cli(sense)).toContain('Quota source unavailable · no verified ADE');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  expect(await cli([...sense, '--ade', 'orca'])).toContain('ade: orca (explicit)');
  orca([], { rateLimits: {} }, 'different-runtime');
  expect(await cli(sense)).toContain('Quota source unavailable · no verified ADE');
  orca();
  expect(await cli(sense)).toContain('ade: orca (auto-detected)');
});

it('uses authenticated project association and handles an empty Orca terminal reply', async () => {
  const request = t3().mockResolvedValue({ providers: [] });
  orca([], { rateLimits: {} }, 'controlled-orca');
  const original = execute.getMockImplementation()!;
  execute.mockImplementation((command, args, options) => {
    const result = original(command, args, options);
    return args?.[0] === 'terminal' ? { ...result, stdout: '' } : result;
  });
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'unverified-terminal-handle');
  expect(await cli(sense)).toContain('Quota source: ambiguous');
  orca();
  config.t3 = { environmentId: 'controlled-environment' };
  expect(await cli(sense)).toContain('ade: t3 (auto-detected)');
  expect(request).toHaveBeenCalledTimes(2);
});

it('uses the explicit built-in source for a configured command sensor and allows read-only diagnostics', async () => {
  config.sensors = { capacity: sensorConfigSchema.parse({ command: ['controlled-command'] }) };
  t3().mockResolvedValue({ providers: [] });
  await expect(cli([...sense, '--refresh'])).rejects.toThrow('Usage refresh requires a built-in capacity sensor');
  expect(await cli([...sense, '--ade', 't3', '--diagnostics'])).toContain('ade: t3 (explicit)');
  expect(execute).not.toHaveBeenCalled();
});

it('keeps signed-out, unknown-account and incomplete-catalog evidence out of applicable policy', async () => {
  config.profiles = { chosen: { provider: 'codex', model: 'configured-model' } };
  for (const role of Object.values(config.roles)) {
    role.profile = 'chosen';
    delete role.candidates;
  }
  config.capacity.throttle = throttlePolicy();
  const checkedAt = new Date(Date.now()).toISOString();
  const provider = {
    driver: 'codex', instanceId: 'codex', enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug: 'configured-model' }],
    usageLimits: { checkedAt, windows: [{ id: 'session', kind: 'session', label: 'Session', usedPercent: 99 }] },
  };
  const request = t3();
  const profiles = () => cli(['config', 'check', '--bindings', '--ade', 't3']);
  request.mockResolvedValue({ providers: [{ ...provider, auth: { status: 'unauthenticated' } }] });
  expect(await profiles()).toContain('incompatible · account_inaccessible');
  expect(await cli([...sense, '--ade', 't3'])).not.toContain('implementer cap');
  request.mockResolvedValue({ providers: [{ ...provider, auth: { status: 'unknown' } }] });
  expect(await cli([...sense, '--ade', 't3'])).not.toContain('implementer cap');
  request.mockResolvedValue({ providers: [{ ...provider, models: [{ slug: 'different' }] }] });
  expect(await profiles()).toContain('incompatible · model_missing');
  expect(await cli([...sense, '--ade', 't3'])).not.toContain('implementer cap');
  request.mockResolvedValue({ providers: [{ ...provider, models: undefined }] });
  expect(await profiles()).toContain('catalog unavailable or incomplete');
  expect(await cli([...sense, '--ade', 't3'])).toContain('codex ·');
});

it('preserves stale observations when a selected ADE fails to refresh', async () => {
  const checkedAt = new Date(Date.now() - config.policy.capacityFreshMs - 1000).toISOString();
  t3().mockResolvedValueOnce({ providers: [{
    driver: 'codex', instanceId: 'codex', enabled: true, installed: true,
    usageLimits: { checkedAt, windows: [{ id: 'other', kind: 'other', label: 'Custom period', usedPercent: 25 }] },
  }] }).mockRejectedValueOnce(new Error('refresh failed'));
  const text = await cli([...sense, '--ade', 't3', '--refresh']);
  expect(text).toContain('Quota source unavailable');
  expect(text).toContain('Custom period 75% left · last known');
});

it('renders the selected source through authorized capacity and still supports configured commands', async () => {
  config.capacitySource = { command: ['controlled-capacity'], cwd: directory, cacheFile: join(directory, 'cache.json') };
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(external()), stderr: '', pid: 1, output: [], signal: null });
  expect(await cli(sense)).toContain('source: configured command');
  orca();
  const flags = ['capacity', '--role', 'coordinator', '--session', 'reader'];
  expect(await cli([...flags, '--ade', 'orca'])).toContain('ade: orca (explicit)');
  delete config.capacitySource;
  vi.stubEnv('PATH', '');
  t3().mockRejectedValue(new Error('unavailable'));
  expect(await cli(flags)).toContain('Quota source unavailable · no verified ADE');
});

it('keeps the current report usable when persisted throttle state cannot be read', async () => {
  config.capacity.throttle = throttlePolicy();
  vi.stubEnv('XDG_CACHE_HOME', directory);
  const storage = throttleStorePath(throttleKey(config, config.id));
  mkdirSync(dirname(storage), { recursive: true });
  writeFileSync(storage, 'invalid fixture');
  t3().mockResolvedValue({ providers: [] });
  expect(await cli([...sense, '--ade', 't3'])).toContain('ade: t3 (explicit)');
});

it('requires Orca runtime identity and matching catalog evidence', async () => {
  vi.stubEnv('PATH', '');
  expect(observeOrcaModelCatalog('codex')).toBeUndefined();
  orca(['codex-model'], { rateLimits: {} }, 'controlled-orca');
  await expect(readOrcaProviderUsage('controlled-orca')).resolves.toEqual({ rateLimits: {} });
  await expect(readOrcaProviderUsage('different-runtime')).rejects.toThrow('Orca account runtime changed');
  expect(observeOrcaModelCatalog('opencode')).toBeUndefined();
  const reply = execute.getMockImplementation()!;
  execute.mockImplementationOnce((...args) => ({ ...reply(...args), status: 2 }));
  expect(observeOrcaModelCatalog('codex')).toBeUndefined();
});

it('keeps undated unattributed Orca data last known and empty usage unavailable', async () => {
  const reply = (weekly?: { usedPercent: number; windowMinutes: number; resetsAt: null }) => ({
    opencode: { accounts: [], activeAccountId: null }, rateLimits: { opencodeGo: { status: 'ok', weekly } },
  });
  const args = [...sense, '--ade', 'orca'];
  orca([], reply({ usedPercent: 71, windowMinutes: 10080, resetsAt: null }));
  await expect(readOrcaProviderUsage('controlled-orca')).resolves.toMatchObject({ rateLimits: {} });
  expect(await cli(args)).toContain('account unattributed · last known · snapshot time unavailable (stale)');
  orca([], reply());
  expect(await cli(args)).toContain('opencode · quota read failed');
});

it('prints external expired and unknown balances alongside available GitHub limits', async () => {
  const command = join(directory, 'controlled-capacity');
  config.capacitySource = { command: [command], cwd: directory, cacheFile: join(directory, 'cache.json') };
  const response = external();
  const initial = response.local_cli[0].quota.pools[0].windows[0];
  const quota = response.local_cli[0].quota;
  Object.assign(quota.pools[0], { windows: [
    { ...initial, state: 'expired_window', resets_at: null, used_percent: null, remaining_percent: null },
    { ...initial, state: 'open', resets_at: null, used_percent: null, remaining_percent: null },
  ] });
  writeFileSync(command, `#!/bin/sh\nprintf '%s\\n' ${quote(JSON.stringify(response))}\n`, { mode: 0o700 });
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(response), stderr: '', pid: 1, output: [], signal: null });
  vi.mocked(github.githubCore).mockReturnValue({ remaining: 701, limit: 5000, resets_at: '2026-11-10T14:00:00.000Z' });
  const output = await cli(sense);
  expect(output).toContain('codex · 5h window expired / 5h unknown');
  expect(output).toContain('GitHub REST 701/5000');
});

it('uses the authenticated T3 terminal even when it inherits a stale thread ID or fails to read quota', async () => {
  orca();
  const request = t3().mockResolvedValueOnce({ providers: [] })
    .mockRejectedValue(new Error('quota snapshot read failed after authentication'));
  const thread = vi.spyOn(projection, 'boundedThread').mockRejectedValue(new Error('stale thread'));
  vi.stubEnv('TERM_PROGRAM', 't3code');
  vi.stubEnv('T3CODE_THREAD_ID', 'stale-thread');
  expect(await cli(sense)).toContain('ade: t3 (auto-detected)');
  expect(await cli(sense)).toMatch(/ade: t3 \(auto-detected\)\n {2}Quota source unavailable/);
  expect(thread).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
});

it('requires the authenticated T3 projection to match the inherited thread', async () => {
  orca();
  const request = t3().mockResolvedValue({ providers: [] });
  const thread = vi.spyOn(projection, 'boundedThread');
  const id = 'native-thread';
  vi.stubEnv('T3CODE_THREAD_ID', id);
  thread.mockResolvedValue({ projection: { thread: { id: 'different-thread' } } });
  const ambiguous = 'Quota source: ambiguous';
  expect(await cli(sense)).toContain(ambiguous);
  expect(thread).toHaveBeenCalledOnce();
  expect(thread.mock.calls[0][2]).toBe(id);
  expect(request).toHaveBeenCalledOnce();

  thread.mockClear().mockResolvedValue({ projection: { thread: { id } } });
  for (const marker of ['ORCA_AGENT_SESSION_ID', 'ORCA_TERMINAL_HANDLE']) {
    vi.stubEnv(marker, 'conflicting-orca-marker');
    expect(await cli(sense)).toContain(ambiguous);
    vi.stubEnv(marker, undefined);
  }
  expect(thread).not.toHaveBeenCalled();
  request.mockRejectedValue(new Error('quota snapshot read failed after thread verification'));
  expect(await cli(sense)).toMatch(/ade: t3 \(auto-detected\)\n {2}Quota source unavailable/);
  expect(execute.mock.calls.some(([, args]) => args?.[0] === 'thread')).toBe(false);
});
