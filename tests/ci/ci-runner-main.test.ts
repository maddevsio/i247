import { afterEach, expect, it, vi } from 'vitest';
import { runCiPlan } from '../../src/ci/ci-plan-runner.js';
import { runCiPhase } from '../../src/ci/ci-runner.js';
vi.mock('../../src/ci/ci-runner.js', () => ({ runCiPhase: vi.fn() }));
vi.mock('../../src/ci/ci-plan-runner.js', () => ({ runCiPlan: vi.fn() }));
afterEach(() => { process.exitCode = 0; });
it('maps the actual structured phase result to the process exit code', async () => {
  const original = process.argv;
  try {
    for (const phase of ['gates', 'plan']) for (const passed of [true, false]) {
      process.argv = ['node', 'ci-runner-main.ts', phase];
      vi.resetModules(); vi.mocked(runCiPhase).mockReturnValue(passed); vi.mocked(runCiPlan).mockReturnValue(passed);
      await import('../../src/ci/ci-runner-main.js');
      expect(process.exitCode).toBe(passed ? 0 : 1);
      if (phase === 'gates') expect(runCiPhase).toHaveBeenCalledWith('gates');
      else expect(runCiPlan).toHaveBeenCalledWith(process.env);
    }
  } finally { process.argv = original; }
});
