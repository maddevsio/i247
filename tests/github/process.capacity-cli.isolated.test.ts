import { assertBudget } from '../fixtures/github-budget.js';
import * as github from '../../src/github/process.js';
import * as graphql from '../../src/github/graphql.js';
import { config, directory, execute, external } from '../fixtures/capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../../src/cli/cli.js';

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
    for (const marker of [raw.token, raw.local_cli[0].account.token, raw.errors[0].reason, 'PRIVATE']) {
      expect(output[invocation]).not.toContain(marker);
    }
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

it.each([
  [['config', 'check', '--native'], 'Quota source selectors require config check --bindings'],
  [['sense', '--sensor', 'board', '--ade', 't3'], 'Quota options require --sensor capacity'],
  [['sense', '--sensor', 'capacity', '--ade', 'orca', '--native'], 'mutually exclusive'],
] as const)('validates quota options before dispatch for %j', async (args, message) => {
  const path = join(directory, 'invalid-quota-selector.yaml');
  writeFileSync(path, stringify(config));
  await expect(async () => cli.runCli([...args, '--config', path], () => {})).rejects.toThrow(message);
  expect(execute).not.toHaveBeenCalled();
});

it('requires T3 for explicitly instance-scoped capacity refresh', () => {
  const path = join(directory, 'instance-source.yaml');
  writeFileSync(path, stringify(config));
  const args = ['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader',
    '--ade', 'orca', '--refresh', '--instance-id', 'account'];
  expect(() => cli.runCli(args, () => {})).toThrow('--instance-id requires T3 quota refresh');
  expect(execute).not.toHaveBeenCalled();
});
