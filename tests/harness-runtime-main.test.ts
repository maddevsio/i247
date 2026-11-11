import { afterEach, expect, it, vi } from 'vitest';
import { updateRuntime } from '../src/harness-runtime.js';
vi.mock('../src/harness-runtime.js', () => ({ runtimeRoot: () => '/controlled/runtime', updateRuntime: vi.fn() }));
afterEach(() => { process.exitCode = 0; vi.restoreAllMocks(); vi.resetModules(); });
it('executes the trusted startup arguments and returns actionable exit-2 refusals', async () => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await import('../src/harness-runtime-main.js');
  expect(updateRuntime).toHaveBeenCalled();
  vi.resetModules();
  vi.mocked(updateRuntime).mockImplementation(() => { throw new Error('missing\nmanifest'); });
  await import('../src/harness-runtime-main.js');
  expect(process.exitCode).toBe(2);
  expect(process.stderr.write).toHaveBeenCalledWith('Runtime refused: Error: missing manifest\n');
});
