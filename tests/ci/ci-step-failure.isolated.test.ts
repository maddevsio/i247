import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import * as briefs from '../../src/ci/ci-brief.js';
import * as ci from '../../src/ci/ci.js';
import { failedCiStep, failedStepTail, reportCiFailure } from '../../src/ci/ci-step-failure.js';
import * as accounting from '../../src/github/github-accounting.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.resetAllMocks());
function failing(name = 'lint', status = 'in_progress') {
  const evidence = nativeCiEvidence();
  return { ...evidence, status: status === 'completed' ? 'failure' as const : 'pending' as const, jobs: [{ ...evidence.jobs[0], status, steps: [{ name, status: 'completed', conclusion: 'failure' }] }] };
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
  expect(failedStepTail(evidence)).toBe(`Diagnostic unavailable\nJob: ${evidence.jobs[0].html_url}`);
  evidence.jobs[0].steps[0].conclusion = 'success';
  expect(failedCiStep(evidence)).toBeNull(); expect(failedStepTail(evidence)).toBeNull();
  reportCiFailure(evidence, vi.fn(), new Set());
  expect(failedCiStep(nativeCiEvidence())).toBeNull();
});

function log(stdout: string) {
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout } as ReturnType<typeof spawnSync>);
}
it('bounds error context to 30 lines and each line to 500 characters, falling back to the step tail', () => {
  const evidence = failing('frontend-e2e', 'completed');
  log(Array.from({ length: 50 }, (_, i) => `check\tfrontend-e2e\tError ${i} ${'x'.repeat(600)}`).join('\n'));
  const tail = failedStepTail(evidence)!.split('\n');
  expect(tail).toHaveLength(31);
  expect(tail[0]).toMatch(/^Error 20/);
  expect(tail.slice(0, -1).every(line => line.length === 500)).toBe(true);
  log('check\tfrontend-e2e\tplain failure\ncheck\tfrontend-e2e\tlast line');
  expect(failedStepTail(evidence)).toContain('plain failure\nlast line');
});
it('reuses a completed job log across wait observations and the final brief within one command', async () => {
  const evidence = failing('frontend-e2e', 'completed');
  log('check\tfrontend-e2e\terror: failed\ncheck\tfrontend-e2e\tFAILED\ncheck\tfrontend-e2e\t✘ failed');
  await accounting.withGithubCommand(() => {
    reportCiFailure(evidence, vi.fn(), new Set());
    const observed = structuredClone(evidence);
    expect(briefs.ciActionableBrief(observed, ci.ciNext(observed, 'feature'), () => null).diagnostic).toContain('error: failed');
    expect(spawnSync).toHaveBeenCalledTimes(1);
    observed.run!.run_attempt++;
    failedStepTail(observed);
    expect(spawnSync).toHaveBeenCalledTimes(2);
  });
  await accounting.withGithubCommand(() => { failedStepTail(evidence); });
  expect(spawnSync).toHaveBeenCalledTimes(3);
});
it('caches unavailable logs for the command rather than retrying on every observation', async () => {
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  await accounting.withGithubCommand(() => {
    expect(failedStepTail(failing('frontend-e2e', 'completed'))).toBeNull();
    expect(failedStepTail(failing('frontend-e2e', 'completed'))).toBeNull();
  });
  expect(spawnSync).toHaveBeenCalledTimes(1);
});
