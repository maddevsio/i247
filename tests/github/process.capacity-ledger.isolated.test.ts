import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import * as bindings from '../../src/config/state/bindings.js';
import * as orcaSettings from '../../src/ade/orca/launch-settings.js';
import { capacityResultSchema } from '../../src/capacity/schema.js';
import { resetAccount, withResetStore } from '../../src/capacity/reset-store.js';
import { currentThrottle, withThrottle } from '../../src/throttle/runtime.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, directory } from '../fixtures/capacity-command-fixture.js';
import { cli, configureCapacityRoles, orca, sense } from '../fixtures/sensors/capacity-selection.js';
import type { ThrottleConfig } from '../../src/config/throttle-schema.js';

vi.mock('node:child_process', { spy: true });

type Remedy = NonNullable<NonNullable<ThrottleConfig['providers']['codex']>['onThreshold']>[number];
const parent = 'controlled-parent';
const activeIdentity = 'controlled-identity-of-the-selected-work-account';
const skippedReset = 'reset: unavailable, reserved or window budget exhausted';
const cases: { name: string; order: Remedy[]; activeCredits: boolean; ledger?: string; expected: string; skipped?: string }[] = [
  { name: 'matched credits selected', order: ['credits', 'stop'], activeCredits: true, expected: 'credits' },
  { name: 'other account credits cannot count', order: ['credits', 'stop'], activeCredits: false, expected: 'stop', skipped: 'credits: no fresh available credits' },
  { name: 'available credits not selected by policy', order: ['stop', 'credits'], activeCredits: true, expected: 'stop' },
  { name: 'other account exhausted ledger', order: ['reset', 'stop'], activeCredits: false, ledger: 'different-account', expected: 'stop', skipped: skippedReset },
  { name: 'selected account exhausted ledger', order: ['reset', 'stop'], activeCredits: false, ledger: activeIdentity, expected: 'stop', skipped: skippedReset },
  { name: 'reset falls through to matched credits', order: ['reset', 'credits', 'stop'], activeCredits: true, ledger: activeIdentity,
    expected: 'credits', skipped: skippedReset },
];

it.each(cases)('observes operational remedy for $name', async ({ order, activeCredits, ledger, expected, skipped }) => {
  const now = Date.now();
  vi.stubEnv('XDG_CACHE_HOME', directory);
  const horizon = now + 600000;
  const spawn = vi.spyOn(processes, 'spawn');
  const reading = (accountId: string, enabled: boolean) => ({
    status: 'ok', updatedAt: now, session: { windowMinutes: 300, usedPercent: 100, resetsAt: horizon },
    usageMetadata: { readingAccount: { accountId, runtime: 'host', wslDistro: null } },
    ...(enabled && { extraUsage: { enabled, unit: 'credits', unlimited: false, balance: 120 } }),
    rateLimitResetCredits: { availableCount: 3 },
  });
  orca([], { codex: { activeAccountId: 'work', accounts: [{ id: 'work' }, { id: 'personal' }] },
    rateLimits: { codex: reading('work', activeCredits), inactiveCodexAccounts: [{ accountId: 'personal', rateLimits: reading('personal', true) }] } });
  vi.stubEnv('ORCA_AGENT_SESSION_ID', parent);
  const accountCli = join(directory, 'orca-ide');
  const script = readFileSync(accountCli, 'utf8').replace('"runtime":{"state":"ready"',
    `"caller":{"live":true,"orcaSessionId":"${parent}"},"runtime":{"state":"ready"`);
  writeFileSync(accountCli, script);
  vi.spyOn(orcaSettings, 'readOrcaLaunchSettings').mockResolvedValue({
    disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {},
  });
  const realBinding = bindings.resolveBinding;
  vi.spyOn(bindings, 'resolveBinding').mockImplementation((cfg, key) => {
    const binding = realBinding(cfg, key);
    return key === 'coordinator' ? { ...binding, session: { backend: 'orca', surface: 'chat', sessionId: parent } } : binding;
  });
  config.profiles = { work: { provider: 'codex', model: 'controlled-model' } };
  configureCapacityRoles('work');
  config.capacity.throttle = { github: {}, providers: { codex: { spendCredits: false, onThreshold: order, maxPerWindow: 1,
    windows: [{ windowMinutes: 300, thresholds: [{ id: 'low', belowPercent: 10, recoverPercent: 15, strategy: 'stop' }] }],
  } } };
  if (ledger) await withResetStore('codex', async (state, save) => {
    state.attempts.push({ key: 'used', window: 'codex/300/' + new Date(horizon).toISOString(), account: resetAccount('codex', ledger),
      id: 'used', state: 'reset', recovered: true, remaining: 3 });
    save();
  });
  await withThrottle(config, config.id, async () => {
    const status = currentThrottle(config, config.id)!;
    expect(status.reasons).toHaveLength(1);
    const reason = status.reasons[0];
    expect(reason).toMatchObject({ bucket: 'codex/300', selectedRemedy: expected, freshness: 'fresh' });
    expect(reason.binding).toMatch(/^ade:/);
    expect(reason.affectedRoles).toContain('implementer');
    expect(reason.skippedRemedies).toEqual(skipped ? [skipped] : []);
    expect(status.mode).toBe(expected === 'credits' ? 'normal' : 'stop');
    expect(status.resetOperations).toBeUndefined();
  });
  if (ledger === activeIdentity) await assertCapacityDisplay(activeCredits);
  expect(spawn).not.toHaveBeenCalled();
});

async function assertCapacityDisplay(activeCredits: boolean) {
  const args = [...sense, '--ade', 'orca'];
  const output = await cli(args);
  expect(output).toContain(`codex [work] · selected · 5h 0% left · credits ${activeCredits ? 120 : 'unknown'} · banked resets 3`);
  expect(output).not.toContain('reset planned');
  expect(output.includes('continue configured profile on credits')).toBe(activeCredits);
  const capacity = ['capacity', '--role', 'coordinator', '--session', 'reader', '--ade', 'orca'];
  const result = capacityResultSchema.parse(JSON.parse(await cli(capacity, 'json')));
  expect(result.products[0]).toMatchObject({ scope: { account: 'work' }, quota: {
    resets: { available_count: 3 }, pools: [{ windows: [{ remaining_percent: 0, window_minutes: 300 }] }],
  } });
}
