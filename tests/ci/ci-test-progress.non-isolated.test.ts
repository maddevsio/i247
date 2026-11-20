import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/ci-api.js';
import type { CiEvidence } from '../../src/ci/ci-evidence.js';
import { reportTestProgress } from '../../src/ci/ci-test-progress.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';

afterEach(() => vi.restoreAllMocks());

function runningSnapshot() {
  const snapshot: CiEvidence = nativeCiEvidence();
  snapshot.jobs[0] = { ...snapshot.jobs[0], status: 'in_progress', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/99' };
  return snapshot;
}

it('shows changed check output once for verified running jobs only', () => {
  const snapshot = runningSnapshot();
  const read = vi.spyOn(api, 'ciApi').mockReturnValue({ output: { summary: 'files 1/2 · running: slow.ts' } });
  const progress = vi.fn();
  const reported = new Set<string>();
  reportTestProgress(snapshot, progress, reported);
  reportTestProgress(snapshot, progress, reported);
  expect(progress).toHaveBeenCalledExactlyOnceWith('CI tests · files 1/2 · running: slow.ts\n');
  read.mockReturnValue({ output: {} });
  reportTestProgress(snapshot, progress, reported);
  read.mockReturnValue({});
  reportTestProgress(snapshot, progress, reported);
  read.mockReturnValue({ output: { summary: 'unrelated' } });
  reportTestProgress(snapshot, progress, reported);
  snapshot.jobs[0].status = 'completed';
  reportTestProgress(snapshot, progress, reported);
  snapshot.jobs[0].check_run_url = 'https://example.com/no-check';
  reportTestProgress(snapshot, progress, reported);
  delete snapshot.jobs[0].check_run_url;
  reportTestProgress(snapshot, progress, reported);
  reportTestProgress({ ...snapshot, repository: null }, progress, reported);
  expect(read).toHaveBeenCalledTimes(5);
});

it('tolerates unavailable progress but preserves admission errors', () => {
  const snapshot = runningSnapshot();
  const read = vi.spyOn(api, 'ciApi').mockImplementation(() => { throw new api.CiApiError('unavailable'); });
  expect(() => reportTestProgress(snapshot, vi.fn(), new Set())).not.toThrow();
  read.mockImplementation(() => { throw new Error('rate limit'); });
  expect(() => reportTestProgress(snapshot, vi.fn(), new Set())).toThrow('rate limit');
});
