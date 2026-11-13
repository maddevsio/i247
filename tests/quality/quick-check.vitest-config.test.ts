import { availableParallelism } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import configure from '../../vitest.config.js';

vi.mock('node:os', () => ({ availableParallelism: vi.fn() }));
beforeEach(() => {
  vi.stubEnv('CI', '');
  vi.stubEnv('VITEST_MAX_WORKERS', '');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it.each(['', 'true'])('caps local and CI=%s workers at a quarter of available CPUs with a minimum of one and prints the choice', ci => {
  vi.stubEnv('CI', ci);
  const output = vi.mocked(console.log);
  for (const [cpus, expected] of [[1, 1], [3, 1], [15, 3], [16, 4]]) {
    vi.mocked(availableParallelism).mockReturnValue(cpus);
    expect(configure({ command: 'serve', mode: 'test' }).test?.maxWorkers).toBe(expected);
    expect(output).toHaveBeenLastCalledWith(`Vitest max workers: ${expected}; available CPUs: ${cpus}`);
  }
});

it('caps CI without an override and lets an explicit override win locally and in CI', () => {
  const output = vi.mocked(console.log);
  vi.mocked(availableParallelism).mockReturnValue(16);
  vi.stubEnv('CI', 'true');
  vi.stubEnv('VITEST_MAX_WORKERS', undefined);
  expect(configure({ command: 'serve', mode: 'test' }).test?.maxWorkers).toBe(4);
  expect(output).toHaveBeenLastCalledWith('Vitest max workers: 4; available CPUs: 16');
  for (const ci of ['', 'true']) {
    vi.stubEnv('CI', ci);
    vi.stubEnv('VITEST_MAX_WORKERS', '2');
    expect(configure({ command: 'serve', mode: 'test' }).test?.maxWorkers).toBe(2);
    expect(output).toHaveBeenLastCalledWith('Vitest max workers: 2; available CPUs: 16');
  }
});
