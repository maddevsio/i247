import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { probe, quote } from '../../src/onboarding/process.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.resetAllMocks());
it('bounds subprocess reads and distinguishes empty success from failure', () => {
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: ' output \n' } as ReturnType<typeof spawnSync>);
  expect(probe('tool', ['arg'])).toBe('output');
  expect(spawnSync).toHaveBeenCalledWith('tool', ['arg'], expect.objectContaining({ cwd: process.cwd(), timeout: 30000, killSignal: 'SIGKILL' }));
  vi.mocked(spawnSync).mockReturnValue({ status: null } as ReturnType<typeof spawnSync>);
  expect(probe('tool', [], '/target')).toBeUndefined();
  expect(quote("a'b")).toBe("'a'\\''b'");
});
