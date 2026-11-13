import { afterEach, expect, it, vi } from 'vitest';
import { failedCiStep, failedStepTail, reportCiFailure } from '../../src/ci/ci-step-failure.js';
import * as ci from '../../src/ci/ci.js';
import { spawnSync } from 'node:child_process';
import * as briefs from '../../src/ci/ci-brief.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.resetAllMocks());
function failing() {
  const evidence = nativeCiEvidence();
  return { ...evidence, status: 'pending' as const, jobs: [{ ...evidence.jobs[0], status: 'in_progress', steps: [{ name: 'lint', status: 'completed', conclusion: 'failure' }] }] };
}
it('reports a step before run completion and streams its log once the job ends', () => {
  const evidence = failing(); const progress = vi.fn(); const reported = new Set<string>();
  expect(failedStepTail(evidence)).toBeNull();
  reportCiFailure(evidence, progress, reported);
  reportCiFailure(evidence, progress, reported);
  expect(progress.mock.calls).toEqual([['CI failing step: lint\n']]);
  expect(briefs.ciActionableBrief(evidence, ci.ciNext(evidence, 'feature')).failed_stage).toBe('lint');
  evidence.jobs[0].status = 'completed';
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'check\tlint\tstatic error\ncheck\ttests\tunrelated\n' } as ReturnType<typeof spawnSync>);
  reportCiFailure(evidence, progress, reported);
  reportCiFailure(evidence, progress, reported);
  expect(progress).toHaveBeenCalledTimes(2);
  expect(progress.mock.calls[1][0]).toContain('static error');
  expect(progress.mock.calls[1][0]).not.toContain('unrelated');
  expect(briefs.ciActionableBrief(evidence, ci.ciNext(evidence, 'feature')).diagnostic).toContain('static error');
});
it('preserves unavailable logs and absent failures without manufacturing success', () => {
  const evidence = failing(); evidence.jobs[0].status = 'completed';
  for (const output of [{ status: 1 }, { status: 0, error: new Error('timeout') }]) {
    vi.mocked(spawnSync).mockReturnValue(output as ReturnType<typeof spawnSync>);
    expect(failedStepTail(evidence)).toBeNull();
    const progress = vi.fn(); reportCiFailure(evidence, progress, new Set());
    expect(progress).toHaveBeenCalledWith('Failing step log unavailable\n');
  }
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: '' } as ReturnType<typeof spawnSync>);
  expect(failedStepTail(evidence)).toBe('Diagnostic unavailable');
  evidence.jobs[0].steps[0].conclusion = 'success';
  expect(failedCiStep(evidence)).toBeNull(); expect(failedStepTail(evidence)).toBeNull();
  reportCiFailure(evidence, vi.fn(), new Set());
  expect(failedCiStep(nativeCiEvidence())).toBeNull();
});
