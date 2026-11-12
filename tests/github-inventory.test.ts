import { expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import inventory from '../src/github-inventory.json' with { type: 'json' };

it('prints the same reviewed fixtures in text and JSON without contacting GitHub', () => {
  const write = vi.fn();
  runCli(['github-inventory', '--format', 'json'], write);
  expect(JSON.parse(write.mock.calls[0][0])).toEqual(inventory);
  runCli(['github-inventory'], write);
  expect(write.mock.calls[1][0]).toContain('board | 0 | 2 | 0 | 15');
  expect(write.mock.calls[1][0]).toContain('variable');
  expect(() => runCli(['github-inventory', '--project', 'example'], write)).toThrow('format only');
});
