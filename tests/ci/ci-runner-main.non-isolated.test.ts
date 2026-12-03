import { afterEach, expect, it, vi } from 'vitest';
const phases = vi.hoisted(() => ({ runMainPush: vi.fn(), runCiPlan: vi.fn(), runCiPhase: vi.fn() }));
vi.mock('../../src/ci/ci-main-push.js', () => phases);
vi.mock('../../src/ci/ci-runner.js', () => phases);
vi.mock('../../src/ci/ci-plan-runner.js', () => phases);
afterEach(() => { process.exitCode = 0; });
it('maps the actual structured phase result to the process exit code', async () => {
  const original = process.argv;
  try {
    for (const phase of ['gates', 'plan', 'main-push']) for (const passed of [true, false]) {
      process.argv = ['node', 'ci-runner-main.ts', phase];
      vi.resetModules(); phases.runCiPhase.mockReturnValue(passed); phases.runCiPlan.mockReturnValue(passed); phases.runMainPush.mockReturnValue(passed);
      await import('../../src/ci/ci-runner-main.js');
      expect(process.exitCode).toBe(passed ? 0 : 1);
      if (phase === 'gates') expect(phases.runCiPhase).toHaveBeenCalledWith('gates');
      else if (phase === 'main-push') expect(phases.runMainPush).toHaveBeenCalledWith(process.env);
      else expect(phases.runCiPlan).toHaveBeenCalledWith(process.env);
    }
  } finally { process.argv = original; }
});
