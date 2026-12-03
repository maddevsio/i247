import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import inventory from '../../src/github/github-inventory.json' with { type: 'json' };

it('prints the same reviewed fixtures in text and JSON without contacting GitHub', async () => {
  const write = vi.fn<(text: string) => void>();
  await runCli(['github-inventory', '--format', 'json'], write);
  expect(JSON.parse(write.mock.calls[0][0])).toEqual(inventory);
  await runCli(['github-inventory'], write);
  expect(write.mock.calls[1][0]).toContain('board | 1 | 3 | 1 | 13 (8)');
  expect(write.mock.calls[1][0]).toContain('+unknown');
  expect(() => runCli(['github-inventory', '--project', 'x'], write)).toThrow("Unknown option '--project'");
});

it.each([{ args: [] }, { args: ['--format', 'text'] }, { args: ['--format', 'json'] }])('supports the actual i247 entry point %j with no inherited FORMAT', ({ args }) => {
  const result = spawnSync('bin/i247', ['github-inventory', ...args], { encoding: 'utf8', env: { ...process.env, FORMAT: undefined } });
  expect(result.status, result.stderr).toBe(0);
  if (args.includes('json')) expect(JSON.parse(result.stdout)).toEqual(inventory);
  else expect(result.stdout).toContain('verb | REST requests');
}, 30000);
