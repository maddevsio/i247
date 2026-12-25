import { config, directory, execute } from '../fixtures/capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { throttlePolicy } from '../fixtures/throttle-fixture.js';
import { runCli } from '../../src/cli/cli.js';
import * as transport from '../../src/ade/t3/read-transport.js';
import * as session from '../../src/ade/t3/read-session.js';
import * as orcaSettings from '../../src/ade/orca/launch-settings.js';
import * as rpc from '../../src/ade/t3/orchestration-rpc.js';

let path: string;
beforeEach(() => {
  for (const marker of ['T3CODE_THREAD_ID', 'TERM_PROGRAM', 'ORCA_TERMINAL_HANDLE', 'ORCA_AGENT_SESSION_ID', 'ORCA_CLI_COMMAND']) {
    vi.stubEnv(marker, undefined);
  }
  vi.stubEnv('XDG_CONFIG_HOME', directory);
  vi.stubEnv('PATH', directory);
  delete config.capacitySource;
  delete config.githubReadiness;
  path = join(directory, 'capacity.yaml');
});

async function cli(args: string[]) {
  writeFileSync(path, JSON.stringify(config));
  const output: string[] = [];
  const before = process.exitCode;
  try {
    await runCli([...args, '--config', path, '--format', 'text'], value => output.push(value));
    return output.join('');
  } finally {
    process.exitCode = before;
  }
}

function t3() {
  vi.spyOn(transport, 'discoverT3Reader').mockResolvedValue({
    home: directory, origin: new URL('http://127.0.0.1:12345'),
    descriptor: { environmentId: 'controlled-environment', serverVersion: '0.1.17', orchestrationProtocolVersion: 2 },
  });
  vi.spyOn(session, 'withT3Session').mockImplementation((_home, run) => run('controlled'));
  return vi.spyOn(rpc, 't3OrchestrationRequest');
}

function orca(models: string[] = []) {
  const accountCli = join(directory, 'orca-ide');
  const response = JSON.stringify({ ok: true, result: { rateLimits: {} } });
  writeFileSync(accountCli, `#!/bin/sh\n[ "$*" = "account list --json" ] || exit 2\nprintf '%s\\n' '${response}'\n`, { mode: 0o700 });
  const responses = {
    status: { ok: true, result: { runtime: { state: 'ready', reachable: true, runtimeId: 'controlled-orca' } } },
    agent: { ok: true, result: { agent: 'codex', origin: 'cli', models: models.map(id => ({ id })) } },
  };
  execute.mockImplementation((_command, args) => {
    const stdout = JSON.stringify(responses[args?.[0] as keyof typeof responses] ?? null);
    return { status: 0, stdout, stderr: '', pid: 1, output: [], signal: null };
  });
}

const sense = ['sense', '--sensor', 'capacity'];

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

it('rejects conflicting selectors before dispatch and refuses an unverified terminal marker', async () => {
  const request = t3().mockRejectedValue(new Error('controlled inaccessible environment'));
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
  configureRoles();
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
  expect(refresh).toContain('opencode [opencode-go] · 7d 28% left · snapshot 0 s ago · refreshed');
  expect(refresh).toContain('opencode [opencode-backup] · 7d 28% left · last known');
  const later = await cli(check);
  expect(await cli([...sense, '--ade', 't3', '--refresh'])).toContain('Refresh: no newer snapshot returned');
  expect(later).toMatch(/Account: opencode-go · signed in\n {2}Model: opencode-go\/deepseek-v4-pro · found in ADE catalog[^\n]*\n {2}Quota: [^\n]+\n {2}Throttling: no action needed/);
});

it('keeps Orca account inventory and per-account refresh results distinct', async () => {
  orca(['codex-model']);
  config.profiles = { work: { provider: 'codex', model: 'codex-model' } };
  configureRoles();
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
  expect(output).toMatch(/codex \[Work\] · selected · 7d 28% left · snapshot 0 s ago · refreshed · notify[^\n]*\n {2}codex \[personal\] · 7d 79% left · last known/);
  expect(output).toContain('codex [backup] · quota unavailable for this account');
  const profile = await cli(['config', 'check', '--bindings', '--ade', 'orca']);
  expect(profile).toMatch(/Account: Work · signed in\n {2}Model: codex-model · found in ADE catalog[^\n]*\n {2}Quota: 7d 28% left/);
});

function configureRoles() {
  for (const role of Object.values(config.roles)) {
    role.profile = 'work';
    delete role.candidates;
  }
}

function installWeeklyPolicy(provider: 'codex' | 'opencode', strategy: 'notify' | 'narrow' | 'stop') {
  const policy = throttlePolicy();
  policy.providers = { [provider]: { spendCredits: false, windows: [{ windowMinutes: 10080,
    thresholds: [{ id: 'weekly', belowPercent: 30, recoverPercent: 35, strategy, ...(strategy === 'narrow' && { maxImplementers: 1 }) }],
  }] } };
  config.capacity.throttle = policy;
}

it.each(['notify', 'narrow', 'stop'] as const)('shows the effective %s threshold on the matched account and profile', async strategy => {
  config.profiles = { work: { provider: 'open-work', model: 'opencode-go/open-model' } };
  configureRoles();
  installWeeklyPolicy('opencode', strategy);
  const checkedAt = new Date(Date.now()).toISOString();
  const weekly = { id: 'weekly', kind: 'weekly', label: 'Weekly', usedPercent: 71 };
  const open = {
    driver: 'opencode', instanceId: 'open-work', enabled: true, installed: true, auth: { status: 'authenticated' },
    models: [{ slug: 'opencode-go/open-model' }],
  };
  const request = t3().mockResolvedValue({ providers: [{ ...open, usageLimits: { checkedAt, windows: [weekly] } }] });
  const output = await cli([...sense, '--ade', 't3']);
  const line = output.split('\n').find(row => row.startsWith('  opencode'));
  expect(line).toContain(`${strategy} · 7d 29% left, below 30%`);
  if (strategy === 'narrow') expect(line).toContain('implementer cap 1');
  if (strategy === 'stop') expect(line).toMatch(/affects .*implementer/);
  const check = ['config', 'check', '--bindings', '--ade', 't3'];
  expect(await cli(check)).toContain(`Throttling: ${strategy} · 7d 29% left, below 30%`);
  for (const window of [{ modelIds: ['other'] }, { providerIds: ['opencode-console'] }]) {
    request.mockResolvedValue({ providers: [{ ...open, usageLimits: { checkedAt, windows: [{ ...weekly, ...window }] } }] });
    expect(await cli(check)).toContain('Throttling: unknown · applicable window unavailable');
  }
});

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
  const rows = output.split('\n').filter(line => /^ {2}(codex|claude|opencode) ·|^ {2}codex \[/.test(line));
  expect(rows).toEqual([
    '  codex [codex-disabled] · account disabled',
    '  codex [codex-missing] · provider unavailable',
    '  codex [codex-signed-out] · account signed out',
    '  codex [codex-unavailable] · credentials_unavailable',
    '  codex [codex-undated] · 7d 10% left · last known · snapshot time unavailable (stale)',
    '  claude · 90m 10% left · last known · snapshot time is in the future (stale)',
    expect.stringContaining('opencode · 7d window expired at'),
  ]);
});
