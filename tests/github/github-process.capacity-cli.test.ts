import { assertBudget } from '../fixtures/github-budget.js';
import { vi } from 'vitest';
import * as github from '../../src/github/github-process.js';
import * as graphql from '../../src/github/github-graphql.js';
import { config, directory, execute, external } from '../fixtures/capacity-command-fixture.js';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../../src/cli/cli.js';

it('provides a concise authorized CLI command with JSON only and no database', async () => {
  const path = join(directory, 'factory.yaml');
  writeFileSync(path, stringify(config));
  const output: string[] = [];
  const args = ['--config', path, '--role', 'coordinator', '--session', 'capacity-operator'];
  await cli.runCli(['--format', 'json', ...args, 'capacity'], value => { output.push(value); });
  await cli.runCli(['--format', 'json', ...args, '--project', 'example', 'capacity'], value => output.push(value));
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
  delete config.projects.example.githubReadiness!.ciSource; // This budget isolates subscription and GitHub quota observation.
  vi.mocked(github.githubCore).mockRestore(); vi.mocked(graphql.githubGraphqlQuota).mockRestore();
  execute.mockImplementation((command) => ({ status: 0, stdout: JSON.stringify(command === 'gh'
    ? { resources: { core: { remaining: 4000, limit: 5000, reset: 2000000000 }, graphql: { remaining: 3000, limit: 5000, reset: 2000000000 } } } : external()),
    stderr: '', pid: 1, output: [], signal: null }));
  const path = join(directory, 'factory.yaml'); writeFileSync(path, stringify(config));
  await assertBudget('capacity both quota buckets', () => cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'root', '--project', 'example'], () => {}));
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
    const snapshot = JSON.parse(output[invocation]);
    expect(snapshot.products[0].quota).toMatchObject({ resets: { available_count: 2, expires_at: ['2026-11-30T20:30:14Z'] }, pools: [{ credits: { balance: 35921.130636 } }] });
    expect(snapshot.cached).toBe(invocation === 1);
    expect(output[invocation]).not.toContain('PRIVATE');
  }
  expect(execute).toHaveBeenCalledOnce();
});

it('writes HTML for the same capacity snapshot while stdout remains a single path', async () => {
  const path = join(directory, 'factory.yaml'); writeFileSync(path, stringify(config));
  const args = ['capacity', '--config', path, '--role', 'coordinator', '--session', 'reader', '--project', 'example'];
  const writes: string[] = [];
  await cli.runCli([...args, '--format', 'json'], text => writes.push(text));
  await cli.runCli([...args, '--format', 'html'], text => writes.push(text));
  expect(writes[1]).toMatch(/^\/[^\n]+\.html\n$/);
  try {
    const source = readFileSync(writes[1].trim(), 'utf8');
    const snapshot = JSON.parse(writes[0]);
    for (const product of snapshot.products) {
      for (const pool of product.quota.pools) {
        for (const window of pool.windows) expect(source).toContain(`${window.remaining_percent}% remaining`);
      }
    }
  } finally { rmSync(dirname(writes[1].trim()), { recursive: true }); }
});
