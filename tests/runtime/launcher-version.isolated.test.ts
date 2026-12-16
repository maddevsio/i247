import { expect, it, vi } from 'vitest';
import { launcherSha } from '../../src/runtime/launcher-version.js';

const sha = 'a'.repeat(40);

it.each(['undefined', 'throw'])('uses the SHA-only flag when JSON is unavailable via %s', failure => {
  const invoke = vi.fn((args: string[]) => {
    if (args[0] === '--version') return sha + '\n';
    if (failure === 'throw') throw new Error('Unknown command');
  });
  expect(launcherSha(invoke)).toBe(sha);
  expect(invoke.mock.calls).toEqual([[['version', '--format', 'json']], [['--version']]]);
});

it.each([
  [JSON.stringify({ sha }), sha],
  ['{', undefined],
  ['null', undefined],
  ['{"sha":1}', undefined],
])('takes the SHA only from the successful JSON response %s', (response, expected) => {
  const invoke = vi.fn(() => response);
  expect(launcherSha(invoke)).toBe(expected);
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['version', '--format', 'json']);
});
