import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import inventory from '../src/github-inventory.json' with { type: 'json' };

it('prints the same reviewed fixtures in text and JSON without contacting GitHub', () => {
  const write = vi.fn();
  runCli(['github-inventory', '--format', 'json'], write);
  expect(JSON.parse(write.mock.calls[0][0])).toEqual(inventory);
  runCli(['github-inventory'], write);
  expect(write.mock.calls[1][0]).toContain('board | 1 | 2 | 1 | 4 (4)');
  expect(write.mock.calls[1][0]).toContain('+unknown');
  expect(() => runCli(['github-inventory', '--project', 'example'], write)).toThrow('format only');
});

it.each([{ args: [] }, { args: ['FORMAT=text'] }, { args: ['FORMAT=json'] }])('supports the actual Make entry point %j with no inherited FORMAT', ({ args }) => {
  const result = spawnSync('make', ['-s', 'github-inventory', ...args], { encoding: 'utf8', env: { ...process.env, FORMAT: undefined } });
  expect(result.status, result.stderr).toBe(0);
  if (args.includes('FORMAT=json')) expect(JSON.parse(result.stdout)).toEqual(inventory);
  else expect(result.stdout).toContain('verb | REST requests');
});
