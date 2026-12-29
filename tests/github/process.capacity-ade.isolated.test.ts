import { randomUUID } from 'node:crypto';
import { config, directory, execute } from '../fixtures/capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../../src/cli/cli.js';
import { createServer } from 'node:net';
import { z } from 'zod';
import { projectedThrottle } from '../../src/throttle/runtime.js';
import { selectCandidate } from '../../src/capacity/candidate-selection.js';
import * as bindings from '../../src/config/state/bindings.js';
import { throttlePolicy } from '../fixtures/throttle-fixture.js';
import { capacityResultSchema } from '../../src/capacity/schema.js';
import * as transport from '../../src/ade/t3/read-transport.js';
import * as session from '../../src/ade/t3/read-session.js';
import * as projection from '../../src/ade/t3/thread-projection.js';
import * as rpc from '../../src/ade/t3/orchestration-rpc.js';

const orcaSettingsRequest = z.object({ id: z.string(), method: z.literal('settings.getAgentLaunch'), authToken: z.string() });

async function withOrcaSettings<T>(runtimeId: string, run: () => T | Promise<T>) {
  const endpoint = join(directory, 'settings.sock');
  const authToken = randomUUID();
  const server = createServer(socket => {
    socket.once('data', chunk => {
      const row = orcaSettingsRequest.parse(JSON.parse(chunk.toString()));
      expect(row.authToken).toBe(authToken);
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

const capacitySenseReport = z.object({ sensors: z.array(z.object({
  id: z.string(), status: z.string(), data: capacityResultSchema,
})) });

async function assertCapacitySense(path: string, ade: 'orca' | 't3') {
  const output: string[] = [];
  const args = ['sense', '--sensor', 'capacity', '--config', path];
  await cli.runCli([...args, '--format', 'text'], value => output.push(value));
  await cli.runCli([...args, '--format', 'json'], value => output.push(value));
  expect(output[0]).toContain(`capacity:\n  ade: ${ade} (auto-detected)\n  codex `);
  expect(output[0]).not.toContain('act-now');
  const codexLines = output[0].split('\n').filter(line => line.startsWith('  codex '));
  expect(codexLines).toHaveLength(ade === 't3' ? 2 : 1);
  expect(output[0]).toContain('  GitHub REST unknown · GraphQL unknown\n');
  if (ade === 't3') {
    expect(codexLines[0]).toContain('codex [codex-first] · 7d 75% left');
    expect(codexLines[1]).toContain('codex [codex-second] · 7d 75% left');
  }
  const report = capacitySenseReport.parse(JSON.parse(output[1]));
  expect(report.sensors[0]).toMatchObject({ id: 'capacity', status: 'observed', data: { ade } });
  const codex = report.sensors[0].data.products.find(row => row.product === 'codex');
  if (ade === 't3') expect(report.sensors[0].data.products.filter(row => row.product === 'codex')).toHaveLength(2);
  expect(codex?.quota).toMatchObject({ status: 'available', pools: [{ windows: [{ window_minutes: 10080 }] }] });
}

it('reads six Orca provider snapshots through the CLI with the host observation timestamp', async () => {
  delete config.capacitySource;
  const observedAt = Date.now();
  const accountCli = join(directory, 'orca-ide');
  const sessionId = 'controlled-orca-session';
  const runtimeId = 'controlled-orca-runtime';
  vi.stubEnv('ORCA_CLI_COMMAND', accountCli);
  orcaTerminalEnvironment();
  const status = { ok: true, result: { runtime: { state: 'ready', reachable: true, runtimeId },
    caller: { live: true, orcaSessionId: sessionId } } };
  execute.mockImplementation((_command, args) => {
    const terminal = { ok: true, result: { terminal: { handle: 'controlled-terminal', connected: true, executionHostId: 'local' } } };
    const stdout = args?.[0] === 'status' ? JSON.stringify(status) : JSON.stringify(terminal);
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
  const snapshot = await withOrcaSettings(runtimeId, async () => {
    const usage = await capacityCliSnapshot(['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--refresh', '--format', 'json']);
    await assertCapacitySense(path, 'orca');
    return usage;
  });
  expect(snapshot).toMatchObject({ source: 'ade', ade: 'orca', status: 'available' });
  expect(snapshot.products.map((row: { product: string }) => row.product)).toEqual(['codex', 'claude', 'cursor', 'antigravity', 'opencode', 'kimi']);
  expect(snapshot.products.find((row: { product: string }) => row.product === 'antigravity')?.scope).toEqual({
    host: 'local', account: 'agy-selected', selected_for_launch: true,
  });
  const labels = snapshot.products.map(row =>
    row.quota.pools[0].windows.map(window => window.label));
  expect(labels).toEqual([
    ['weekly'], ['session', 'weekly', 'Fable'], ['Cursor Models', 'Other Models'],
    ['weekly', 'Gemini 5h', 'Claude/GPT weekly'], ['session', 'weekly', 'monthly'], ['session', 'weekly', 'monthly'],
  ]);
  for (const row of snapshot.products) {
    expect(row.quota.observed_at).toBe(new Date(observedAt).toISOString());
    expect(row.quota.pools[0].windows.every(window => window.remaining_percent === 24.5)).toBe(true);
  }
  assertOrcaTerminal(snapshot, sessionId, observedAt);
});

function orcaTerminalEnvironment() {
  vi.stubEnv('ORCA_AGENT_SESSION_ID', undefined);
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'controlled-terminal');
  vi.stubEnv('TERM_PROGRAM', undefined);
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
}

function assertOrcaTerminal(snapshot: z.infer<typeof capacityResultSchema>, sessionId: string, observedAt: number) {
  expect(execute.mock.calls.some(([, args]) => args?.join(' ') === 'terminal show --terminal controlled-terminal --environment local --json')).toBe(true);
  expect(snapshot.caller_session).toBeUndefined();
  assertOrcaCandidates({ ...snapshot, caller_session: sessionId }, sessionId, observedAt);
}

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
  const [unclassified, gemini, claude] = snapshot.products.find(row => row.product === 'antigravity')!.quota.pools[0].windows;
  unclassified.remaining_percent = 0;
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
  vi.stubEnv('TERM_PROGRAM', undefined);
  execute.mockReturnValue({ status: null, stdout: '', stderr: '', pid: 1, output: [], signal: 'SIGTERM',
    error: Object.assign(new Error('thread show timed out'), { code: 'ETIMEDOUT' }) });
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
    .mockResolvedValueOnce(earlier).mockResolvedValueOnce({ providers: [] }).mockResolvedValueOnce(snapshotReply)
    .mockResolvedValueOnce(snapshotReply).mockResolvedValueOnce({ providers: [] }).mockResolvedValue(snapshotReply);
  const path = join(directory, 't3.yaml');
  writeFileSync(path, stringify(config));
  const args = ['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--format', 'json'];
  const ordinary = await capacityCliSnapshot(args);
  const refresh = ['--refresh', '--instance-id', 'codex-second'];
  const refreshed = await capacityCliSnapshot([...args, ...refresh]);
  const unchanged = await capacityCliSnapshot([...args, ...refresh]);
  assertT3Requests(request.mock.calls.map(([, , command]) => command));
  expect(ordinary).toMatchObject({ ade: 't3', source_selection: 'auto', caller_session: id });
  expect(ordinary.products[0].quota.observed_at).toBe(previous);
  expect(unchanged.products[0].quota.observed_at).toBe(checkedAt);
  assertT3Matrix(refreshed, checkedAt);
  expect(refreshed.refresh?.some(row => row.advanced)).toBe(true);
  expect(unchanged.refresh?.some(row => row.advanced)).toBe(false);
  await assertT3Terminal(path);
});

async function assertT3Terminal(path: string) {
  await assertCapacitySense(path, 't3');
  vi.stubEnv('TERM_PROGRAM', 't3code');
  vi.stubEnv('T3CODE_THREAD_ID', undefined);
  await assertCapacitySense(path, 't3');
  expect(execute.mock.calls.some(([, args]) => args?.[0] === 'thread')).toBe(false);
}

function assertT3Requests(requests: Parameters<typeof rpc.t3OrchestrationRequest>[2][]) {
  expect(requests).toEqual([
    { tag: 'server.getConfig', payload: {} },
    { tag: 'server.getConfig', payload: {} },
    { tag: 'server.refreshProviders', payload: { instanceId: 'codex-second', limitsOnly: true, fresh: true } },
    { tag: 'server.getConfig', payload: {} },
    { tag: 'server.getConfig', payload: {} },
    { tag: 'server.refreshProviders', payload: { instanceId: 'codex-second', limitsOnly: true, fresh: true } },
    { tag: 'server.getConfig', payload: {} },
  ]);
}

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
