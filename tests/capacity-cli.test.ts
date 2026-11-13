import { assertBudget } from './github-budget.js';
import { vi } from 'vitest';
import * as github from '../src/github-process.js';
import * as graphql from '../src/github-graphql.js';
import { config, directory, execute, external } from './capacity-command-fixture.js';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../src/cli.js';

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
  for (const identity of [[], ['--role', 'coordinator'], ['--session', 'reader']]) {
    await cli.runCli(['capacity', '--config', path, '--format', 'json', ...identity], value => output.push(value));
    expect(JSON.parse(output.at(-1)!)).toMatchObject({ source: 'command', products: [{ product: 'codex' }] });
  }
  for (const invalid of [[], [...args, '--db', '', 'capacity'], [...args, 'capacity', 'extra']]) {
    expect(() => cli.runCli(invalid.length === 0 ? ['capacity'] : invalid, () => {})).toThrow('capacity requires');
  }
  expect(() => cli.runCli(['--format', 'json', '--config', path, '--role', 'implementer', '--session', 'worker', 'capacity'], () => {})).toThrow('Forbidden');
});

it('binds capacity to both quota buckets without charging their quota-free core observations', async () => {
  vi.mocked(github.githubCore).mockRestore(); vi.mocked(graphql.githubGraphqlQuota).mockRestore();
  execute.mockImplementation((command) => ({ status: 0, stdout: JSON.stringify(command === 'gh'
    ? { resources: { core: { remaining: 4000, limit: 5000, reset: 2000000000 }, graphql: { remaining: 3000, limit: 5000, reset: 2000000000 } } } : external()),
    stderr: '', pid: 1, output: [], signal: null }));
  const path = join(directory, 'factory.yaml'); writeFileSync(path, stringify(config));
  await assertBudget('capacity both quota buckets', () => cli.runCli(['capacity', '--config', path, '--role', 'coordinator', '--session', 'root', '--project', 'example'], () => {}));
});

it('writes HTML for the same capacity snapshot while stdout remains a single path', async () => {
  const path = join(directory, 'factory.yaml'); writeFileSync(path, stringify(config));
  const args = ['capacity', '--config', path, '--project', 'example'];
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
