import { assertBudget } from '../fixtures/github-budget.js';
import * as github from '../../src/github/process.js';
import * as graphql from '../../src/github/graphql.js';
import { config, directory, execute, external } from '../fixtures/capacity-command-fixture.js';
import { createServer } from 'node:net';
import { z } from 'zod';
import { projectedThrottle } from '../../src/throttle/runtime.js';
import { selectCandidate } from '../../src/capacity/candidate-selection.js';
import * as bindings from '../../src/config/state/bindings.js';
import { throttlePolicy } from '../fixtures/throttle-fixture.js';
import { writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { capacityResultSchema } from '../../src/capacity/schema.js';
import * as cli from '../../src/cli/cli.js';
import * as transport from '../../src/ade/t3/read-transport.js';
import * as session from '../../src/ade/t3/read-session.js';
import * as projection from '../../src/ade/t3/thread-projection.js';
import * as rpc from '../../src/ade/t3/orchestration-rpc.js';

it('provides a concise authorized CLI command with JSON only and no database', async () => {
  const path = join(directory, 'factory.yaml');
  writeFileSync(path, stringify(config));
  const output: string[] = [];
  const args = ['--config', path, '--role', 'coordinator', '--session', 'capacity-operator'];
  await cli.runCli(['--format', 'json', ...args, 'capacity'], value => { output.push(value); });
  await cli.runCli(['--format', 'json', ...args, 'capacity'], value => output.push(value));
  expect(JSON.parse(output[1])).toMatchObject({ source: 'command', cached: true });
  expect(JSON.parse(output[0])).toMatchObject({ source: 'command', products: [{ product: 'codex' }] });
  await cli.runCli([...args, 'capacity'], value => output.push(value));
  expect(output.at(-1)).toContain('capacity available');
  for (const identity of [[], ['--role', 'coordinator'], ['--session', 'reader'], ['--role', ' ', '--session', 'reader'], ['--role', 'coordinator', '--session', ' ']]) {
    expect(() => cli.runCli(['capacity', '--config', path, ...identity], () => {})).toThrow('capacity requires');
  }
  for (const invalid of [[], [...args, 'capacity', 'extra']]) {
    expect(() => cli.runCli(invalid.length === 0 ? ['capacity'] : invalid, () => {})).toThrow('capacity requires');
  }
  for (const flag of ['--db', '--task']) {
    expect(() => cli.runCli([...args, 'capacity', flag, 'legacy'], () => {})).toThrow('Unknown option');
  }
  expect(() => cli.runCli(['--format', 'json', '--config', path, '--role', 'implementer', '--session', 'worker', 'capacity'], () => {})).toThrow('Forbidden');
});

it('binds capacity to both quota buckets without charging their quota-free core observations', async () => {
  delete config.githubReadiness!.ciSource; // This budget isolates subscription and GitHub quota observation.
  vi.mocked(github.githubCore).mockRestore(); vi.mocked(graphql.githubGraphqlQuota).mockRestore();
  const rateLimit = { resources: { core: { remaining: 4000, limit: 5000, reset: 2000000000 }, graphql: { remaining: 3000, limit: 5000, reset: 2000000000 } } };
  writeFileSync(join(directory, 'gh'), `#!/bin/sh\n[ "$*" = "api --hostname github.com rate_limit --include" ] || exit 2\nprintf '%s\\n' '${JSON.stringify(rateLimit)}'\n`, { mode: 0o700 });
  vi.stubEnv('PATH', [directory, process.env.PATH].filter(Boolean).join(delimiter));
  execute.mockImplementation((command) => ({ status: 0, stdout: JSON.stringify(command === 'gh'
    ? rateLimit : external()),
    stderr: '', pid: 1, output: [], signal: null }));
  const path = join(directory, 'factory.yaml'); writeFileSync(path, stringify(config));
  await assertBudget('capacity both quota buckets', () => cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'root'], () => {}));
});

it('preserves v2 recovery observations through CLI JSON and cached restart without leaking metadata', async () => {
  const raw = external(); raw.schema_version = 2;
  Object.assign(raw.local_cli[0].quota, { resets: { available_count: 2, expires_at: ['2026-11-30T20:30:14Z'], id: 'PRIVATE_RESET' } });
  Object.assign(raw.local_cli[0].quota.pools[0], { credits: { has_credits: true, unlimited: false, balance: 35921.130636, id: 'PRIVATE_CREDIT' } });
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  const path = join(directory, 'recovery.yaml'); writeFileSync(path, stringify(config));
  const output: string[] = [];
  for (let invocation = 0; invocation < 2; invocation++) {
    await cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--format', 'json'], value => output.push(value));
    const snapshot: unknown = JSON.parse(output[invocation]);
    expect(snapshot).toHaveProperty('products.0.quota.resets.available_count', 2);
    expect(snapshot).toHaveProperty('products.0.quota.resets.expires_at', ['2026-11-30T20:30:14Z']);
    expect(snapshot).toHaveProperty('products.0.quota.pools.length', 1);
    expect(snapshot).toHaveProperty('products.0.quota.pools.0.credits.balance', 35921.130636);
    expect(snapshot).toHaveProperty('cached', invocation === 1);
    expect(output[invocation]).not.toContain('PRIVATE');
  }
  expect(execute).toHaveBeenCalledOnce();
});

it('refuses ADE refresh for an external capacity source without invoking it', async () => {
  const path = join(directory, 'factory.yaml');
  writeFileSync(path, stringify(config));
  await expect(cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--refresh'], () => {}))
    .rejects.toThrow('Usage refresh requires an ADE-backed capacity source');
  expect(execute).not.toHaveBeenCalled();
});

it('refuses an instance selector without an explicit refresh', () => {
  const path = join(directory, 'instance.yaml');
  writeFileSync(path, stringify(config));
  expect(() => cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--instance-id', 'fixture'], () => {}))
    .toThrow('--instance-id requires --refresh');
  expect(execute).not.toHaveBeenCalled();
});

const orcaSettingsRequest = z.object({ id: z.string(), method: z.literal('settings.getAgentLaunch'),
  authToken: z.literal('fixture-token') });

async function withOrcaSettings<T>(runtimeId: string, run: () => T | Promise<T>) {
  const endpoint = join(directory, 'settings.sock');
  const authToken = 'fixture-token';
  const server = createServer(socket => {
    socket.once('data', chunk => {
      const row = orcaSettingsRequest.parse(JSON.parse(chunk.toString()));
      socket.end(JSON.stringify({ id: row.id, ok: true, _meta: { runtimeId }, result: { settings: {
        disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {},
      } } }) + '\n');
    });
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(endpoint, resolve));
  try {
    vi.stubEnv('ORCA_USER_DATA_PATH', directory);
    writeFileSync(join(directory, 'orca-runtime.json'), JSON.stringify({
      runtimeId, authToken, transports: [{ kind: 'unix', endpoint }],
    }), { mode: 0o600 });
    return await run();
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

it('reads six Orca provider snapshots through the CLI with the host observation timestamp', async () => {
  delete config.capacitySource;
  const observedAt = Date.now();
  const accountCli = join(directory, 'orca-ide');
  const sessionId = 'controlled-orca-session';
  const runtimeId = 'controlled-orca-runtime';
  vi.stubEnv('ORCA_CLI_COMMAND', accountCli);
  vi.stubEnv('ORCA_AGENT_SESSION_ID', sessionId);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  const status = { ok: true, result: { runtime: { state: 'ready', reachable: true, runtimeId },
    caller: { live: true, orcaSessionId: sessionId } } };
  execute.mockImplementation((_command, args) => {
    const stdout = args?.[0] === 'status' ? JSON.stringify(status) : '';
    return { status: 0, stdout, stderr: '', pid: 1, output: [], signal: null };
  });
  const reading = { status: 'ok', updatedAt: observedAt, weekly: { usedPercent: 75.5, windowMinutes: 10080, resetsAt: null } };
  const weekly = reading.weekly;
  const sessionWindow = { ...weekly, windowMinutes: 300 };
  const monthly = { ...weekly, windowMinutes: 44640 };
  const rateLimits = {
    codex: reading,
    claude: { ...reading, session: sessionWindow, fableWeekly: weekly },
    cursor: { ...reading, weekly: null, usageMetadata: { credentialSource: 'keychain', authProvenance: 'fixture-cli-account' }, buckets: [
      { ...monthly, name: 'Cursor Models' }, { ...monthly, name: 'Other Models' },
    ] },
    antigravity: { ...reading, usageMetadata: { account: { id: 'agy-selected' } }, buckets: [
      { ...sessionWindow, name: 'Gemini 5h', group: 'Gemini' }, { ...weekly, name: 'Claude/GPT weekly', group: 'Claude/GPT' },
    ] },
    opencodeGo: { ...reading, session: sessionWindow, monthly },
    kimi: { ...reading, session: sessionWindow, monthly },
  };
  const response = JSON.stringify({ ok: true, result: { rateLimits, antigravity: {
    activeAccountId: 'agy-selected', selectedAccountId: 'agy-selected', chatUsesAgy: true, chatGoogleSignInInUse: 'agy',
  } } });
  writeFileSync(accountCli, `#!/bin/sh\n[ "$*" = "account list --json" ] || exit 2\nprintf '%s\\n' '${response}'\n`, { mode: 0o700 });
  const path = join(directory, 'orca.yaml');
  writeFileSync(path, stringify(config));
  const output: string[] = [];
  await withOrcaSettings(runtimeId, () => cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--refresh', '--format', 'json'],
    value => output.push(value)));
  const snapshot = capacityResultSchema.parse(JSON.parse(output[0]));
  expect(snapshot).toMatchObject({ source: 'ade', ade: 'orca', status: 'available' });
  expect(snapshot.products.map((row: { product: string }) => row.product)).toEqual(['codex', 'claude', 'cursor', 'antigravity', 'opencode', 'kimi']);
  expect(snapshot.products.find((row: { product: string }) => row.product === 'antigravity')?.scope).toEqual({
    host: 'local', account: 'agy-selected', selected_for_launch: true,
  });
  const labels = snapshot.products.map(row =>
    row.quota.pools[0].windows.map(window => window.label));
  expect(labels).toEqual([
    ['weekly'], ['session', 'weekly', 'Fable'], ['Cursor Models', 'Other Models'],
    ['Gemini 5h', 'Claude/GPT weekly'], ['session', 'weekly', 'monthly'], ['session', 'weekly', 'monthly'],
  ]);
  for (const row of snapshot.products) {
    expect(row.quota.observed_at).toBe(new Date(observedAt).toISOString());
    expect(row.quota.pools[0].windows.every(window => window.remaining_percent === 24.5)).toBe(true);
  }
  assertOrcaCandidates(snapshot, sessionId, observedAt);
});

function assertOrcaCandidates(snapshot: z.infer<typeof capacityResultSchema>, sessionId: string, observedAt: number) {
  const binding = bindings.resolveBinding(config, 'coordinator');
  const resolveBinding = bindings.resolveBinding;
  const parent = vi.spyOn(bindings, 'resolveBinding').mockImplementation((project, key) => key === 'coordinator' ? { ...binding,
    session: { backend: 'orca', surface: 'chat', sessionId } } : resolveBinding(project, key));
  config.capacity.throttle = throttlePolicy();
  const rule = config.capacity.throttle.providers.codex!.windows[0];
  const cursorPolicy = { spendCredits: false, windows: [{ ...rule, windowMinutes: 44640, thresholds: [
    { id: 'low', belowPercent: 30, recoverPercent: 35, strategy: 'stop' as const },
  ] }] };
  config.capacity.throttle.providers.cursor = cursorPolicy;
  config.capacity.throttle.providers.antigravity = { spendCredits: false, windows: [rule] };
  config.profiles.cursor = { provider: 'cursor', model: 'cursor-model' };
  config.profiles.agy = { provider: 'antigravity', model: 'gemini' };
  config.roles.implementer.candidates = ['cursor', 'agy'];
  config.roles.implementer.profile = 'cursor';
  config.roles.reviewer.profile = 'agy';
  expect(projectedThrottle(config, snapshot)?.reasons).toMatchObject([
    { bucket: 'cursor/44640', strategy: 'stop', affectedRoles: ['implementer'] },
  ]);
  expect(selectCandidate(config, 'implementer', snapshot, observedAt)).toMatchObject({
    candidate: config.profiles.agy, reasons: ['cursor/44640 below 30% until unknown reset'],
  });
  cursorPolicy.windows[0].thresholds[0].belowPercent = 20;
  expect(selectCandidate(config, 'implementer', snapshot, observedAt)?.candidate).toEqual(config.profiles.cursor);
  assertAntigravityPolicy(snapshot);
  parent.mockReturnValue({ ...binding, session: { backend: 'orca', surface: 'chat', sessionId: 'foreign' } });
  expect(selectCandidate(config, 'implementer', snapshot, observedAt)?.candidate).toBeNull();
}

function assertAntigravityPolicy(snapshot: z.infer<typeof capacityResultSchema>) {
  config.profiles.claudeAgy = { provider: 'antigravity', model: 'claude-sonnet' };
  config.roles.implementer.profile = 'agy';
  config.roles.reviewer.profile = 'claudeAgy';
  const rule = config.capacity.throttle!.providers.codex!.windows[0];
  config.capacity.throttle!.providers.antigravity = {
    spendCredits: false, windows: [{ ...rule, thresholds: [rule.thresholds[2]] },
      { ...rule, windowMinutes: 10080, thresholds: [rule.thresholds[2]] }],
  };
  const [gemini, claude] = snapshot.products.find(row => row.product === 'antigravity')!.quota.pools[0].windows;
  gemini.remaining_percent = 1;
  expect(projectedThrottle(config, snapshot)?.reasons).toMatchObject([
    { bucket: 'antigravity/300', affectedRoles: ['implementer'] },
  ]);
  gemini.remaining_percent = 80;
  claude.remaining_percent = 1;
  expect(projectedThrottle(config, snapshot)?.reasons).toMatchObject([
    { bucket: 'antigravity/10080', affectedRoles: ['reviewer'] },
  ]);
}

it('requests only T3 usage refresh for the exact instance and reads the resulting provider snapshot', async () => {
  delete config.capacitySource;
  const id = 'controlled-t3-thread';
  vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', undefined);
  vi.stubEnv('T3CODE_THREAD_ID', id);
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify({ thread: { threadId: id, archived: false } }),
    stderr: '', pid: 1, output: [], signal: null });
  vi.spyOn(transport, 'discoverT3Reader').mockResolvedValue({
    home: directory, origin: new URL('http://127.0.0.1:12345'),
    descriptor: { environmentId: 'fixture-environment', serverVersion: '0.1.17', orchestrationProtocolVersion: 2 },
  });
  vi.spyOn(session, 'withT3Session').mockImplementation((_home, run) => run('controlled'));
  vi.spyOn(projection, 'boundedThread').mockResolvedValue({ projection: { thread: { id } } });
  const checkedAt = new Date(Date.now()).toISOString();
  const previous = new Date(Date.now() - 1000).toISOString();
  const weekly = { id: 'weekly', label: 'Weekly', kind: 'weekly', usedPercent: 25 };
  const fiveHours = { ...weekly, id: 'session', label: '5h', kind: 'session' };
  const monthly = { ...weekly, id: 'monthly', label: 'Monthly', kind: 'monthly', windowDurationMins: 43200 };
  const instance = (driver: string, instanceId: string, windows?: object[]) => ({
    driver, instanceId, enabled: true, installed: true, ...(windows && { usageLimits: { checkedAt, windows } }),
  });
  const snapshotReply = {
    providers: [
      instance('codex', 'codex-first', [weekly]),
      instance('codex', 'codex-second', [weekly]),
      instance('claude', 'claude', [fiveHours, weekly, { ...weekly, id: 'fable-weekly', label: 'Fable', modelIds: ['fable'] }]),
      instance('cursor', 'cursor', ['Total', 'Auto', 'API'].map(label => ({ ...monthly, id: label, label }))),
      instance('antigravity', 'antigravity', [
        { ...fiveHours, id: 'gemini-5h', label: 'Gemini 5h', modelIds: ['gemini'] },
        { ...weekly, id: '3p-weekly', label: 'Claude/GPT weekly', modelIds: ['claude', 'gpt'] },
      ]),
      instance('opencode', 'opencode-go', [fiveHours, weekly, monthly]),
      instance('kimi', 'kimi-acp'),
    ],
  };
  const earlier = { providers: snapshotReply.providers.map(provider => ({
    ...provider, usageLimits: provider.usageLimits && { ...provider.usageLimits, checkedAt: previous },
  })) };
  const request = vi.spyOn(rpc, 't3OrchestrationRequest').mockResolvedValueOnce(earlier)
    .mockResolvedValueOnce({ providers: [] }).mockResolvedValueOnce(snapshotReply)
    .mockResolvedValueOnce({ providers: [] }).mockResolvedValueOnce(snapshotReply);
  const path = join(directory, 't3.yaml');
  writeFileSync(path, stringify(config));
  const args = ['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--format', 'json'];
  const ordinary = await capacityCliSnapshot(args);
  const refresh = ['--refresh', '--instance-id', 'codex-second'];
  const refreshed = await capacityCliSnapshot([...args, ...refresh]);
  const unchanged = await capacityCliSnapshot([...args, ...refresh]);
  expect(request.mock.calls.map(([, , command]) => command)).toEqual([
    { tag: 'server.getConfig', payload: {} },
    { tag: 'server.refreshProviders', payload: { instanceId: 'codex-second', limitsOnly: true, fresh: true } },
    { tag: 'server.getConfig', payload: {} },
    { tag: 'server.refreshProviders', payload: { instanceId: 'codex-second', limitsOnly: true, fresh: true } },
    { tag: 'server.getConfig', payload: {} },
  ]);
  expect(ordinary.products[0].quota.observed_at).toBe(previous);
  expect(unchanged.products[0].quota.observed_at).toBe(checkedAt);
  assertT3Matrix(refreshed, checkedAt);
});

async function capacityCliSnapshot(args: string[]) {
  const output: string[] = [];
  await cli.runCli(args, value => output.push(value));
  return capacityResultSchema.parse(JSON.parse(output[0]));
}

function assertT3Matrix(snapshot: z.infer<typeof capacityResultSchema>, checkedAt: string) {
  expect(snapshot).toMatchObject({ ade: 't3', status: 'available' });
  expect(snapshot.products.filter((row: { product: string }) => row.product === 'codex')).toMatchObject([
    { scope: { account: 'codex-first' }, quota: { observed_at: checkedAt } },
    { scope: { account: 'codex-second' }, quota: { observed_at: checkedAt } },
  ]);
  expect(snapshot.products.slice(2).map(row =>
    [row.product, row.quota.status, row.quota.pools.flatMap(pool => pool.windows.map(window => window.label))])).toEqual([
    ['claude', 'available', ['5h', 'Weekly', 'Fable']],
    ['cursor', 'available', ['Total', 'Auto', 'API']],
    ['antigravity', 'available', ['Gemini 5h', 'Claude/GPT weekly']],
    ['opencode', 'available', ['5h', 'Weekly', 'Monthly']],
    ['kimi', 'unknown', []],
  ]);
}
