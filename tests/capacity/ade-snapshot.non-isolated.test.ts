import { afterEach, expect, it, vi } from 'vitest';
import * as caller from '../../src/ade/caller.js';
import * as orca from '../../src/ade/orca/provider-usage.js';
import * as settings from '../../src/ade/orca/launch-settings.js';
import * as t3 from '../../src/ade/t3/provider-usage.js';
import { adeCapacity } from '../../src/capacity/ade-snapshot.js';
import { configuration } from '../fixtures/fixture.js';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const now = Date.parse('2026-11-10T12:00:00.000Z');
const windows = { usedPercent: 100, windowMinutes: 0, resetsAt: null };
const standard = { disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {} };

function orcaBoundary(usage: Awaited<ReturnType<typeof orca.readOrcaProviderUsage>>) {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.spyOn(caller, 'resolveCaller').mockReturnValue({ backend: 'orca', sessionId: 'local', send: false, runtimeId: 'fixture' });
  vi.spyOn(orca, 'readOrcaProviderUsage').mockResolvedValue(usage);
  return vi.spyOn(settings, 'readOrcaLaunchSettings');
}

it.each(['cli', 'keychain', 'desktop'])('keeps Cursor observation visible and matches local launch authority for %s', async credentialSource => {
  orcaBoundary({ rateLimits: { cursor: {
    status: 'ok', updatedAt: now, buckets: [{ ...windows, name: 'Cursor Models' }],
    usageMetadata: { credentialSource, authProvenance: 'fixture-account' },
  } } }).mockResolvedValue(standard);
  const snapshot = await adeCapacity(configuration());
  expect(snapshot.products.find(row => row.product === 'cursor')).toMatchObject({
    quota: { status: 'available', pools: [{ windows: [{ state: 'exhausted', window_minutes: null }] }] },
  });
  expect(snapshot.products.find(row => row.product === 'cursor')?.scope?.selected_for_launch ?? false).toBe(credentialSource !== 'desktop');
});

it.each([
  { agentCmdOverrides: { cursor: 'custom' } },
  { disabledTuiAgents: ['cursor'] },
  { agentChoices: { userArgs: { cursor: '--custom' } } },
  { agentPermission: { userArgs: { cursor: '--custom' } } },
  { environmentNames: { cursor: ['CUSTOM'] } },
])('refuses quota attribution for a custom Orca route %j', async override => {
  orcaBoundary({ rateLimits: { cursor: {
    status: 'ok', updatedAt: now, session: windows, usageMetadata: { credentialSource: 'cli', authProvenance: 'fixture-account' },
  } } }).mockResolvedValue({ ...standard, ...override });
  const snapshot = await adeCapacity(configuration());
  expect(snapshot.products.find(row => row.product === 'cursor')?.scope?.selected_for_launch).toBe(false);
});

it('keeps an empty Orca reading unknown and refuses an instance selector before loading accounts', async () => {
  orcaBoundary({ rateLimits: { codex: { status: 'ok', updatedAt: now,
    usageMetadata: { readingAccount: { accountId: null, runtime: 'host', wslDistro: null } } },
  } }).mockResolvedValue(undefined);
  const snapshot = await adeCapacity(configuration());
  expect(snapshot.products[0]).toMatchObject({ scope: { account: 'system-default' }, quota: { status: 'unknown', pools: [] } });
  await expect(adeCapacity(configuration(), { instanceId: 'foreign' })).rejects.toThrow('requires a verified T3 caller');
});

it('keeps stale, failed and unavailable T3 evidence unknown', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.stubEnv('T3CODE_THREAD_ID', 'local');
  const config = configuration();
  const checkedAt = new Date(now - config.policy.capacityFreshMs - 1).toISOString();
  const provider = { driver: 'codex', instanceId: 'work', installed: true, enabled: true, usageLimits: {
    checkedAt, windows: [{ id: 'weekly', label: 'Weekly', kind: 'weekly' as const, usedPercent: 25 }],
  } };
  let failed = false;
  const read = vi.spyOn(t3, 'readT3ProviderUsage').mockImplementation(async (_thread, _environment, _refresh, authenticated) => {
    authenticated?.();
    if (failed) throw new Error('controlled failure');
    return { environmentId: 'fixture', providers: [
      provider,
      { ...provider, instanceId: 'failed', usageLimits: { ...provider.usageLimits, unavailable: { reason: 'probeFailed' } } },
    ] };
  });
  const snapshot = await adeCapacity(config);
  expect(snapshot.products.filter(row => row.product === 'codex').map(row => row.quota.status)).toEqual(['unknown', 'unknown']);
  failed = true;
  expect(await adeCapacity(config)).toMatchObject({ status: 'unknown', reason: 'command_failed' });
  expect(read).toHaveBeenCalledTimes(2);
});

it('keeps a WSL account separate from the ordinary Orca host reading', async () => {
  orcaBoundary({ rateLimits: { codex: { status: 'ok', updatedAt: now, session: windows,
    usageMetadata: { readingAccount: { accountId: 'wsl-account', runtime: 'wsl', wslDistro: 'fixture-distro' } },
  } } }).mockResolvedValue(standard);
  const snapshot = await adeCapacity(configuration());
  expect(snapshot.products[0].scope).toBeUndefined();
  expect(snapshot.products[0].quota).toMatchObject({ status: 'unknown', freshness: 'last_known' });
});

it('leaves quota unknown without a verified ADE caller', async () => {
  vi.spyOn(caller, 'resolveCaller').mockReturnValue({ backend: null, sessionId: null });
  vi.spyOn(caller, 'observeLocalOrca').mockReturnValue({ reason: 'Controlled runtime unavailable' });
  vi.spyOn(t3, 'readT3ProviderUsage').mockRejectedValue(new Error('Controlled runtime unavailable'));
  const read = vi.spyOn(orca, 'readOrcaProviderUsage');
  expect(await adeCapacity(configuration())).toMatchObject({ status: 'unknown', reason: 'unconnected', products: [] });
  expect(read).not.toHaveBeenCalled();
});

it('keeps the host default, saved credential problems and an unattributed inactive reading separate', async () => {
  const activeReading = { status: 'ok' as const, updatedAt: now, session: windows, usageMetadata: {
    readingAccount: { runtime: 'host' as const, accountId: null, wslDistro: null },
  } };
  orcaBoundary({ rateLimits: {
    codex: activeReading, inactiveCodexAccounts: [
      { accountId: 'backup', rateLimits: activeReading },
    ],
  }, codex: {
    accounts: [{ id: 'backup', signedOutAt: now }, { id: 'wsl', managedHomeRuntime: 'wsl' }],
    activeAccountIdsByRuntime: { host: null }, activeAccountId: 'wsl',
    systemDefault: { hasAuth: true },
  } }).mockResolvedValue(standard);
  const rows = (await adeCapacity(configuration())).products.filter(row => row.product === 'codex');
  expect(rows).toMatchObject([
    { scope: { account: 'backup', selected_for_launch: false }, account_status: 'unauthenticated',
      quota: { reason: 'quota_unavailable_for_account' } },
    { scope: { account: 'system-default', selected_for_launch: true }, account_status: 'authenticated',
      quota: { status: 'available' } },
  ]);
});

it('reports missing default authentication separately from an empty account inventory', async () => {
  orcaBoundary({
    rateLimits: {}, codex: { accounts: [], activeAccountId: null, systemDefault: { hasAuth: false } },
    claude: { accounts: [], activeAccountId: null }, opencode: { accounts: [], activeAccountId: null },
  }).mockResolvedValue(undefined);
  const rows = (await adeCapacity(configuration())).products;
  expect(rows.slice(0, 2)).toMatchObject([
    { scope: { account: 'system-default', selected_for_launch: false }, account_status: 'unauthenticated' },
    { product: 'claude', quota: { status: 'unknown', reason: 'provider_error' } },
  ]);
});
