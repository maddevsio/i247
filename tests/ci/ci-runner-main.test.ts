import { afterEach, expect, it, vi } from 'vitest';
import { runCiPhase } from '../../src/ci/ci-runner.js';
vi.mock('../../src/ci/ci-runner.js', () => ({ runCiPhase: vi.fn() }));
afterEach(() => { process.exitCode = 0; });
it('maps the actual structured phase result to the process exit code', async () => {
  const original = process.argv;
  process.argv = ['node', 'ci-runner-main.ts', 'gates'];
  try {
    for (const passed of [true, false]) {
      vi.resetModules(); vi.mocked(runCiPhase).mockReturnValue(passed);
      await import('../../src/ci/ci-runner-main.js');
      expect(process.exitCode).toBe(passed ? 0 : 1);
      expect(runCiPhase).toHaveBeenCalledWith('gates');
    }
  } finally { process.argv = original; }
});
