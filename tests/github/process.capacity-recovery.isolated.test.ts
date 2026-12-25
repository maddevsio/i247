import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { capacityResultSchema } from '../../src/capacity/schema.js';
import { config } from '../fixtures/capacity-command-fixture.js';
import * as orcaSettings from '../../src/ade/orca/launch-settings.js';
import { configureCapacityRoles, cli, orca, sense, t3 } from '../fixtures/sensors/capacity-selection.js';

vi.mock('node:child_process', { spy: true });

const capacity = ['capacity', '--role', 'coordinator', '--session', 'reader'];

it('keeps T3 reset summaries tied to their instance and reading timestamp without native recovery', async () => {
  const spawn = vi.spyOn(processes, 'spawn');
  const checkedAt = new Date(Date.now()).toISOString();
  const expiry = '2026-12-31T20:00:00Z';
  const secondaryExpiry = '2027-01-02T00:00:00Z';
  const windows = [{ id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent: 90, resetsAt: '2026-11-14T12:00:00Z' }];
  const provider = (instanceId: string, resetCredits?: unknown, observed: string | null = checkedAt) => ({
    driver: 'codex', instanceId, enabled: true, installed: true, auth: { status: 'authenticated' },
    usageLimits: { checkedAt: observed, windows, resetCredits, credits: { balance: 120 } },
  });
  const request = t3().mockResolvedValue({ providers: [
    provider('work', { availableCount: 2, nextExpiresAt: expiry, options: [
      { creditId: 'PRIVATE', availableCount: 1, expiresAt: secondaryExpiry },
      { creditId: 'PRIVATE', availableCount: 0, expiresAt: '2027-01-01T00:00:00Z' },
    ] }),
    provider('personal', { availableCount: 0 }),
    provider('missing'),
    provider('malformed', { availableCount: -1 }),
    provider('undated', { availableCount: 3 }, null),
  ] });
  const text = await cli([...sense, '--ade', 't3']);
  expect(text).toContain('codex [work] · 7d 10% left · credits unknown · banked resets 2 (expires 12-31, 01-02)');
  expect(text).toContain('codex [personal] · 7d 10% left · credits unknown · banked resets 0');
  for (const id of ['missing', 'malformed', 'undated']) {
    expect(text).toContain(`codex [${id}] · 7d 10% left · credits unknown · banked resets unknown`);
  }
  const json = capacityResultSchema.parse(JSON.parse(await cli([...capacity, '--ade', 't3'], 'json')));
  expect(json.products.slice(0, 2)).toMatchObject([
    { scope: { host: 'controlled-environment', account: 'work' }, quota: { observed_at: checkedAt, resets: { available_count: 2, expires_at: [expiry, secondaryExpiry] } } },
    { scope: { account: 'personal' }, quota: { resets: { available_count: 0, expires_at: [] } } },
  ]);
  expect(json.products[0].quota.pools[0]).not.toHaveProperty('credits');
  expect(JSON.stringify(json)).not.toContain('PRIVATE');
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
  vi.spyOn(orcaSettings, 'readOrcaLaunchSettings').mockResolvedValue({
    disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {},
  });
  config.profiles = { codex: { provider: 'codex', model: 'shown-model' } };
  configureCapacityRoles('codex');
  config.capacity.throttle = { github: {}, providers: { codex: { spendCredits: false, onThreshold: ['credits', 'notify'],
    windows: [{ windowMinutes: 10080, thresholds: [{ id: 'weekly', belowPercent: 20, recoverPercent: 25, strategy: 'notify' }] }],
  } } };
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
