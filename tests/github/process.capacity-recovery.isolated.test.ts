import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { capacityResultSchema } from '../../src/capacity/schema.js';
import { config } from '../fixtures/capacity-command-fixture.js';
import * as orcaSettings from '../../src/ade/orca/launch-settings.js';
import { configureCapacityRoles, cli, orca, sense, t3 } from '../fixtures/sensors/capacity-selection.js';

vi.mock('node:child_process', { spy: true });

const capacity = ['capacity', '--role', 'coordinator', '--session', 'reader'];

it('keeps T3 windows readable when reset-bank freshness is unverified', async () => {
  const spawn = vi.spyOn(processes, 'spawn');
  const checkedAt = new Date(Date.now()).toISOString();
  const expiry = '2026-12-31T20:00:00Z';
  const windows = [{ id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent: 90, resetsAt: '2026-11-14T12:00:00Z' }];
  useWeeklyPolicy('codex', 'reset');
  const provider = (instanceId: string, resetCredits?: unknown) => ({
    driver: 'codex', instanceId, enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug: 'shown-model' }],
    usageLimits: { checkedAt, windows, resetCredits, credits: { balance: 120 } },
  });
  const request = t3().mockResolvedValue({ providers: [
    provider('codex', { availableCount: 2, nextExpiresAt: expiry }),
    provider('personal', { availableCount: 0 }),
  ] });
  const text = await cli([...sense, '--ade', 't3']);
  for (const id of ['codex', 'personal']) {
    expect(text).toContain(`codex [${id}] · 7d 10% left · credits unknown · banked resets unknown · snapshot 0 s ago`);
  }
  expect(text).toContain('notify · 7d 10% left, below 20%');
  expect(text).not.toContain('reset planned');
  const json = capacityResultSchema.parse(JSON.parse(await cli([...capacity, '--ade', 't3'], 'json')));
  expect(json.products[0]).toMatchObject({
    scope: { host: 'controlled-environment', account: 'codex' }, quota: { observed_at: checkedAt, status: 'available' },
  });
  for (const row of json.products.filter(row => row.product === 'codex')) {
    expect(row.quota).not.toHaveProperty('resets');
    expect(row.quota.pools[0]).not.toHaveProperty('credits');
  }
  expect(request.mock.calls.map(([, , entry]) => entry.tag)).toEqual(['server.getConfig', 'server.getConfig']);
  expect(spawn).not.toHaveBeenCalled();
});

it('keeps Orca credit and bank readings attributed to the original host account', async () => {
  const spawn = vi.spyOn(processes, 'spawn');
  const updatedAt = Date.now();
  const expiry = Date.parse('2026-12-31T20:00:00Z');
  const weekly = { usedPercent: 90, windowMinutes: 10080, resetsAt: updatedAt + 60000 };
  const reading = { status: 'ok', updatedAt, weekly };
  const metadata = (accountId: string) => ({ readingAccount: { accountId, runtime: 'host', wslDistro: null } });
  const recovery = { extraUsage: { unit: 'credits', enabled: true, unlimited: false, balance: 120 },
    rateLimitResetCredits: { availableCount: 2, nextExpiresAt: expiry, credits: [
      { expiresAt: expiry, status: 'available' }, { expiresAt: expiry + 1000, status: 'consumed' },
    ] } };
  standardOrcaLaunch();
  useWeeklyPolicy('codex', 'credits');
  orca([], {
    codex: { activeAccountId: 'work', accounts: ['work', 'personal', 'mismatched', 'unlimited', 'optional'].map(id => ({ id })) },
    rateLimits: {
      codex: { ...reading, ...recovery, usageMetadata: metadata('work') },
      inactiveCodexAccounts: [
        { accountId: 'personal', rateLimits: { ...reading, extraUsage: { ...recovery.extraUsage, balance: 0 },
          rateLimitResetCredits: { availableCount: 0, credits: 'malformed' } } },
        { accountId: 'unlimited', rateLimits: { ...reading, extraUsage: { ...recovery.extraUsage, unlimited: true, balance: 0 } } },
        { accountId: 'optional', rateLimits: { ...reading, extraUsage: { unit: 'credits', enabled: true, balance: 'malformed' },
          rateLimitResetCredits: { availableCount: -1 } } },
        { accountId: 'mismatched', rateLimits: { ...reading, ...recovery, usageMetadata: metadata('work') } },
      ],
      claude: { ...reading, ...recovery, usageMetadata: { ...metadata('claude'), unverifiableOwner: true } },
      cursor: { ...reading, ...recovery },
    },
  });
  const text = await cli([...sense, '--ade', 'orca']);
  expect(text).toMatch(/codex \[work\] · (selected · )?7d 10% left · credits 120 · banked resets 2 \(expires 12-31\)/);
  for (const row of [
    'codex [personal] · 7d 10% left · credits 0 · banked resets 0',
    'codex [mismatched] · quota unavailable for this account · credits unknown · banked resets unknown',
    'codex [unlimited] · 7d 10% left · credits unlimited · banked resets unknown',
    'codex [optional] · 7d 10% left · credits available · banked resets unknown',
    'claude [claude] · 7d 10% left · credits unknown · banked resets unknown',
    'cursor · 7d 10% left · credits unknown · banked resets unknown',
  ]) expect(text).toContain(row);
  expect(text.match(/Throttling: continue configured profile on credits/g)).toHaveLength(1);
  const json = capacityResultSchema.parse(JSON.parse(await cli([...capacity, '--ade', 'orca'], 'json')));
  expect(json.products.slice(0, 2)).toMatchObject([
    { scope: { host: 'local', account: 'work' }, quota: { observed_at: new Date(updatedAt).toISOString(),
      pools: [{ credits: { has_credits: true, unlimited: false, balance: 120 } }],
      resets: { available_count: 2, expires_at: [new Date(expiry).toISOString()] } } },
    { scope: { account: 'personal' }, quota: { pools: [{ credits: { balance: 0 } }], resets: { available_count: 0 } } },
  ]);
  expect(spawn).not.toHaveBeenCalled();
});

it.each([
  { product: 'claude' as const, source: 'live-session', offset: 60000, planned: false, expected: 'unknown' },
  { product: 'codex' as const, source: 'live-session', offset: 60000, planned: false, expected: 'unknown' },
  { product: 'codex' as const, source: undefined, offset: -1000, planned: false, expected: 'unknown' },
  { product: 'codex' as const, source: undefined, offset: 60000, planned: true, expected: '2' },
])('renders the correct remedy for a $product bank with source $source and expiry offset $offset', async ({ product, source, offset, planned, expected }) => {
  const spawn = vi.spyOn(processes, 'spawn');
  const now = Date.now();
  const metadata = { source, readingAccount: { accountId: 'work', runtime: 'host', wslDistro: null } };
  const reading = { status: 'ok', updatedAt: now, usageMetadata: metadata, weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: now + 600000 },
    rateLimitResetCredits: { availableCount: 2, nextExpiresAt: now + offset, credits: [
      { status: 'available', expiresAt: now + 120000 },
    ] } };
  standardOrcaLaunch();
  useWeeklyPolicy(product, 'reset');
  orca([], { [product]: { activeAccountId: 'work', accounts: [{ id: 'work' }] }, rateLimits: { [product]: reading } });
  const args = ['--ade', 'orca'];
  for (const command of [sense, capacity]) {
    const output = await cli([...command, ...args]);
    expect(output).toContain(`${product} [work] · selected · 7d 0% left · credits unknown · banked resets ${expected}`);
    expect(output).toContain(`${planned ? 'reset' : 'notify'} · 7d 0% left, below 20%`);
    expect(output.includes('Throttling: reset planned')).toBe(planned);
    expect(output).not.toContain('reset operation');
  }
  const json = capacityResultSchema.parse(JSON.parse(await cli([...capacity, ...args], 'json')));
  const readingQuota = json.products.find(row => row.product === product)!.quota;
  expect(readingQuota).toMatchObject({ status: 'available', observed_at: new Date(now).toISOString(),
    pools: [{ windows: [{ remaining_percent: 0, resets_at: new Date(now + 600000).toISOString() }] }] });
  if (planned) {
    expect(readingQuota.resets).toEqual({ available_count: 2, expires_at: [60000, 120000].map(ms => new Date(now + ms).toISOString()) });
  } else expect(readingQuota).not.toHaveProperty('resets');
  expect(spawn).not.toHaveBeenCalled();
});

function useWeeklyPolicy(product: 'codex' | 'claude', remedy: 'credits' | 'reset') {
  config.profiles = { work: { provider: product, model: 'shown-model' } };
  configureCapacityRoles('work');
  config.capacity.throttle = { github: {}, providers: { [product]: { spendCredits: false, onThreshold: [remedy, 'notify'],
    windows: [{ windowMinutes: 10080, thresholds: [{ id: 'weekly', belowPercent: 20, recoverPercent: 25, strategy: 'notify' }] }],
  } } };
}

function standardOrcaLaunch() {
  vi.spyOn(orcaSettings, 'readOrcaLaunchSettings').mockResolvedValue({
    disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {},
  });
}
