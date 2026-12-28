import { config, directory, execute } from '../fixtures/capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { capacityResultSchema } from '../../src/capacity/schema.js';
import { z } from 'zod';
import { withThrottle } from '../../src/throttle/runtime.js';
import { throttlePolicy } from '../fixtures/throttle-fixture.js';
import * as transport from '../../src/ade/t3/read-transport.js';
import * as orcaSettings from '../../src/ade/orca/launch-settings.js';

import { configureCapacityRoles, cli, t3, orca, sense } from '../fixtures/sensors/capacity-selection.js';

const senseReport = z.object({ sensors: z.array(z.object({ data: capacityResultSchema })) });

it('reads a single verified ADE from Bash and asks for a source when both respond', async () => {
  const request = t3().mockResolvedValue({ providers: [] });
  expect(await cli(sense)).toContain('ade: t3 (auto-detected)');
  orca();
  const ambiguous = await cli(sense);
  expect(ambiguous.split('\n').slice(1, 4)).toEqual([
    '  Quota source: ambiguous · both Orca and T3 are available',
    '  Select --ade orca, --ade t3, or --native.',
    '  GitHub REST unknown · GraphQL unknown',
  ]);
  expect(ambiguous).not.toContain('codex ·');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'unverified-terminal-handle');
  expect(await cli(sense)).toContain('Quota source: ambiguous');
  expect(await cli([...sense, '--ade', 'orca'])).toContain('ade: orca (explicit)');
  expect(await cli([...sense, '--ade', 't3'])).toContain('ade: t3 (explicit)');
  expect(request).toHaveBeenCalledTimes(4);
  expect(execute.mock.calls.some(([, args]) => args?.[0] === 'thread')).toBe(false);
});

it('falls back from an unreadable Orca quota source only during plain-shell discovery', async () => {
  orca([], { rateLimits: 'unreadable quota payload' });
  const request = t3().mockResolvedValue({ providers: [] });
  expect(await cli(sense)).toContain('ade: t3 (auto-detected)');
  request.mockClear();
  expect(await cli([...sense, '--ade', 'orca'])).toContain('Quota source unavailable · verify the local orca runtime');
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'verified-orca-terminal');
  const terminal = await cli(sense);
  expect(terminal).toMatch(/ade: orca \(auto-detected\)\n {2}Quota source unavailable/);
  expect(request).not.toHaveBeenCalled();
});

it('rejects conflicting selectors before dispatch and refuses an unverified terminal marker', async () => {
  const request = t3().mockRejectedValue(new Error('controlled inaccessible environment'));
  const unavailable = vi.mocked(transport.discoverT3Reader);
  unavailable.mockRejectedValue(new Error('controlled unavailable descriptor'));
  vi.stubEnv('TERM_PROGRAM', 't3code');
  await expect(cli([...sense, '--ade', 'orca', '--native'])).rejects.toThrow('mutually exclusive');
  expect(request).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(await cli(sense)).toContain('Quota source unavailable · no verified ADE');
  expect(await cli([...sense, '--ade', 't3'])).toContain('Quota source unavailable · verify the local t3 runtime and authentication.');
});

it('keeps T3 account and catalog evidence independent of a usage-only refresh', async () => {
  const profiles = [
    ['work', 'opencode-go', 'opencode-go/deepseek-v4-pro', 'opencode'],
    ['backup', 'opencode-backup', 'opencode-go/deepseek-v4.1-flash', 'opencode'],
    ['claude', 'claudeAgent', 'claude-sonnet', 'claudeAgent'],
    ['kimi', 'acpRegistry_kimi_code', 'kimi-code', 'acpRegistry'],
  ] as const;
  config.profiles = Object.fromEntries(profiles.map(([name, provider, model]) => [name, { provider, model }]));
  configureCapacityRoles('work');
  config.roles.implementer.candidates = ['backup', 'claude', 'kimi'];
  const now = Date.now();
  const stale = new Date(now - config.policy.capacityFreshMs - 1000).toISOString();
  const recent = new Date(now).toISOString();
  const weekly = { id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent: 72 };
  const providers = profiles.map(([name, instanceId, slug, driver]) => ({
    driver, instanceId, enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug }], ...(name !== 'kimi' && { usageLimits: { checkedAt: stale, windows: [weekly] } }),
  }));
  const newer = { ...providers[0], usageLimits: { checkedAt: recent, windows: [weekly] } };
  const request = t3().mockResolvedValue({ providers });
  const check = ['config', 'check', '--bindings', '--ade', 't3'];
  const earlier = await cli(check);
  expect(earlier).toMatch(/Account: opencode-go · signed in\n {2}Model: opencode-go\/deepseek-v4-pro · found in ADE catalog/);
  expect(earlier).toMatch(/Model: claude-sonnet · found in ADE catalog/);
  expect(earlier).toMatch(/Account: acpRegistry_kimi_code · signed in[^]*Quota: signed in · quota unavailable from ADE/);
  expect(earlier).toContain('Throttling: unknown · quota snapshot is stale');
  request.mockResolvedValueOnce({ providers }).mockResolvedValueOnce({}).mockResolvedValue({ providers: [newer, ...providers.slice(1)] });
  const refresh = await cli([...sense, '--ade', 't3', '--refresh']);
  expect(refresh).toContain('opencode [opencode-go] · 7d 28% left · credits unknown · banked resets unknown · snapshot 0 s ago · refreshed');
  expect(refresh).toContain('opencode [opencode-backup] · 7d 28% left · credits unknown · banked resets unknown · last known');
  const later = await cli(check);
  expect(await cli([...sense, '--ade', 't3', '--refresh'])).toContain('Refresh: no newer snapshot returned');
  expect(later).toMatch(/Account: opencode-go · signed in\n {2}Model: opencode-go\/deepseek-v4-pro · found in ADE catalog[^\n]*\n {2}Quota: [^\n]+\n {2}Throttling: no action needed/);
});

it('shows unattributed Orca OpenCode Go windows with their real age in Bash and the integrated terminal', async () => {
  config.profiles = { work: { provider: 'opencode', model: 'opencode-go/open-model' } };
  configureCapacityRoles('work');
  installWeeklyPolicy('opencode', 'stop');
  const observed = Date.now() - 12000;
  const orcaWindow = (usedPercent: number, windowMinutes: number) => ({ usedPercent, windowMinutes, resetsAt: null });
  orca([], {
    opencode: { accounts: [], activeAccountId: null },
    rateLimits: { opencodeGo: { status: 'ok', updatedAt: observed, session: orcaWindow(15, 300), weekly: orcaWindow(71, 10080) } },
  });
  const explicit = [...sense, '--ade', 'orca'];
  const line = 'opencode · 5h 85% left / 7d 29% left · credits unknown · banked resets unknown · account unattributed · snapshot 12 s ago';
  expect(await cli(explicit)).toContain(line);
  const { sensors } = senseReport.parse(JSON.parse(await cli(explicit, 'json')));
  const reading = sensors[0].data.products.find((row: { product: string }) => row.product === 'opencode');
  expect(reading).toMatchObject({ quota: { status: 'available', observed_at: new Date(observed).toISOString(), reason: 'account_unattributed' } });
  expect(Object.keys(reading!)).toEqual(['product', 'quota']);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'verified-orca-terminal');
  const auto = await cli(sense);
  expect(auto).toContain('ade: orca (auto-detected)');
  expect(auto.split('\n').find(row => row.startsWith('  opencode'))).toBe('  ' + line);
  const profiles = await cli(['config', 'check', '--bindings', '--ade', 'orca']);
  expect(profiles).toContain('Throttling: unknown · matching quota unavailable');
});

it('keeps Orca account inventory and per-account refresh results distinct', async () => {
  orca(['codex-model']);
  config.profiles = { work: { provider: 'codex', model: 'codex-model' } };
  configureCapacityRoles('work');
  installWeeklyPolicy('codex', 'notify');
  const now = Date.now();
  const old = now - config.policy.capacityFreshMs - 1000;
  const reading = (updatedAt: number, usedPercent: number) => ({
    status: 'ok', updatedAt, weekly: { usedPercent, windowMinutes: 10080, resetsAt: null },
  });
  const response = (updatedAt: number) => ({ ok: true, result: {
    codex: { activeAccountId: 'work', accounts: [{ id: 'work', displayName: 'Work' }, { id: 'personal' }, { id: 'backup' }] },
    rateLimits: { codex: { ...reading(updatedAt, 72), usageMetadata: { readingAccount: { runtime: 'host', accountId: 'work', wslDistro: null } } },
      inactiveCodexAccounts: [{ accountId: 'personal', rateLimits: reading(old, 21) }] },
  } });
  const accountCli = join(directory, 'orca-ide');
  const marker = join(directory, 'read-account');
  writeFileSync(accountCli, `#!/bin/sh
[ "$*" = "account list --json" ] || exit 2
if [ -e '${marker}' ]; then
  printf '%s\n' '${JSON.stringify(response(now))}'
else
  : > '${marker}'
  printf '%s\n' '${JSON.stringify(response(old))}'
fi
`, { mode: 0o700 });
  vi.spyOn(orcaSettings, 'readOrcaLaunchSettings').mockResolvedValue({
    disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {},
  });
  const output = await cli([...sense, '--ade', 'orca', '--refresh']);
  expect(output).toMatch(/codex \[Work\] · selected · 7d 28% left · credits unknown · banked resets unknown · snapshot 0 s ago · refreshed · notify[^\n]*\n {2}codex \[personal\] · 7d 79% left · credits unknown · banked resets unknown · last known/);
  expect(output).toContain('codex [backup] · quota unavailable for this account');
  const profile = await cli(['config', 'check', '--bindings', '--ade', 'orca']);
  expect(profile).toMatch(/Account: Work · signed in\n {2}Model: codex-model · found in ADE catalog[^\n]*\n {2}Quota: 7d 28% left/);
});

function installWeeklyPolicy(provider: 'codex' | 'opencode', strategy: 'notify' | 'narrow' | 'stop') {
  const policy = throttlePolicy();
  policy.providers = { [provider]: { spendCredits: false, windows: [{ windowMinutes: 10080,
    thresholds: [{ id: 'weekly', belowPercent: 30, recoverPercent: 35, strategy, ...(strategy === 'narrow' && { maxImplementers: 1 }) }],
  }] } };
  config.capacity.throttle = policy;
}

function openCodeProfile() {
  config.profiles = { work: { provider: 'open-work', model: 'opencode-go/open-model' } };
  configureCapacityRoles('work');
  return {
    driver: 'opencode', instanceId: 'open-work', enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug: 'opencode-go/open-model' }],
  };
}

it.each(['notify', 'narrow', 'stop'] as const)('shows the effective %s threshold on the matched account and profile', async strategy => {
  const open = openCodeProfile();
  installWeeklyPolicy('opencode', strategy);
  const checkedAt = new Date(Date.now()).toISOString();
  const weekly = { id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent: 71 };
  const request = t3().mockResolvedValue({ providers: [{ ...open, usageLimits: { checkedAt, windows: [weekly] } }] });
  const output = await cli([...sense, '--ade', 't3']);
  const line = output.split('\n').find(row => row.startsWith('  opencode'));
  expect(line).toContain(`${strategy} · 7d 29% left, below 30%`);
  if (strategy === 'narrow') expect(line).toContain('implementer cap 1');
  if (strategy === 'stop') expect(line).toMatch(/affects .*implementer/);
  const check = ['config', 'check', '--bindings', '--ade', 't3'];
  const fresh = await cli(check);
  expect(fresh).toContain(`Throttling: ${strategy} · 7d 29% left, below 30%`);
  if (strategy === 'narrow') {
    assertNarrowRoles(fresh, false);
    await withThrottle(config, config.id, () => undefined);
    const stale = new Date(Date.now() - config.policy.capacityFreshMs - 1000).toISOString();
    request.mockResolvedValue({ providers: [{ ...open, usageLimits: { checkedAt: stale, windows: [weekly] } }] });
    assertNarrowRoles(await cli(check), true);
  }
  for (const window of [{ modelIds: ['other'] }, { providerIds: ['opencode-console'] }]) {
    request.mockResolvedValue({ providers: [{ ...open, usageLimits: { checkedAt, windows: [{ ...weekly, ...window }] } }] });
    expect(await cli(check)).toContain('Throttling: unknown · applicable window unavailable');
  }
  request.mockResolvedValue({ providers: [{ ...open, usageLimits: { checkedAt, windows: [{ ...weekly, providerIds: ['opencode-go'] }] } }] });
  expect(await cli(check)).toContain(`Throttling: ${strategy} · 7d 29% left, below 30%`);
});

it('shows a retained narrow action through recovery and missing quota on the same verified route', async () => {
  const open = openCodeProfile();
  installWeeklyPolicy('opencode', 'narrow');
  const reply = (usedPercent: number) => ({ providers: [{ ...open, usageLimits: {
    checkedAt: new Date(Date.now()).toISOString(), windows: [{ id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent }],
  } }] });
  const request = t3().mockResolvedValue(reply(71));
  await withThrottle(config, config.id, () => undefined);
  const check = () => cli(['config', 'check', '--bindings', '--ade', 't3']);
  const read = () => cli([...sense, '--ade', 't3']);
  request.mockResolvedValue(reply(68));
  const recovery = 'narrow · 7d 32% left, recovers at 35% · implementer cap 1';
  expect(await check()).toContain(recovery);
  expect(await read()).toContain(recovery);
  request.mockResolvedValue({ providers: [open] });
  const retained = 'narrow · 7d 29% left, below 30% · implementer cap 1 · last known';
  expect(await read()).toContain(retained);
  const missing = await check();
  expect(missing).toContain(retained);
  expect(missing.match(/implementer cap 1/g)).toHaveLength(1);
  request.mockResolvedValue({ providers: [{ ...open, instanceId: 'open-other' }] });
  expect(await read()).not.toContain('implementer cap');
  expect(await check()).toContain('Throttling: unknown · matching quota unavailable');
});

function assertNarrowRoles(report: string, retained: boolean) {
  const lines = report.split('\n');
  const throttle = (role: string) => lines.slice(lines.findIndex(line => line.startsWith(`roles.${role}.profile`)) + 1)
    .find(line => line.includes('Throttling:'));
  const prefix = '  Throttling: narrow · 7d 29% left, below 30%';
  const suffix = retained ? ' · last known' : '';
  expect(throttle('implementer')).toBe(prefix + ' · implementer cap 1' + suffix);
  expect(throttle('reviewer')).toBe(retained ? '  Throttling: unknown · quota snapshot is stale' : prefix);
}

it('does not use unavailable, expired, future or undated T3 usage as fresh account evidence', async () => {
  const now = Date.now();
  const iso = (distance: number) => new Date(now + distance).toISOString();
  const weekly = { id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent: 90 };
  const provider = (driver: string, instanceId: string) => ({
    driver, instanceId, enabled: true, installed: true, models: [{ slug: 'model' }], auth: { status: 'authenticated' },
  });
  t3().mockResolvedValue({ providers: [
    { ...provider('codex', 'codex-disabled'), enabled: false },
    { ...provider('codex', 'codex-missing'), installed: false },
    { ...provider('codex', 'codex-signed-out'), auth: { status: 'unauthenticated' } },
    { ...provider('codex', 'codex-unavailable'), availability: 'unavailable' },
    { ...provider('codex', 'codex-undated'), usageLimits: { windows: [weekly] } },
    { ...provider('claudeAgent', 'claude-future'), usageLimits: { checkedAt: iso(1000), windows: [{ ...weekly, windowDurationMins: 90 }] } },
    { ...provider('opencode', 'open-expired'), usageLimits: { checkedAt: iso(0), windows: [{ ...weekly, resetsAt: iso(-1000) }] } },
    { ...provider('acpRegistry', 'acpRegistry_other'), usageLimits: { checkedAt: iso(0), windows: [weekly] } },
  ] });
  const output = await cli([...sense, '--ade', 't3']);
  const rows = output.split('\n').filter(line => /^ {2}(codex|claude|opencode) \[/.test(line));
  expect(rows).toEqual([
    '  codex [codex-disabled] · account disabled · credits unknown · banked resets unknown',
    '  codex [codex-missing] · provider unavailable · credits unknown · banked resets unknown',
    '  codex [codex-signed-out] · account signed out · credits unknown · banked resets unknown',
    '  codex [codex-unavailable] · credentials_unavailable · credits unknown · banked resets unknown',
    '  codex [codex-undated] · 7d 10% left · credits unknown · banked resets unknown · last known · snapshot time unavailable (stale)',
    '  claude [claude-future] · 90m 10% left · credits unknown · banked resets unknown · last known · snapshot time is in the future (stale)',
    expect.stringContaining('opencode [open-expired] · 7d window expired at'),
  ]);
});
