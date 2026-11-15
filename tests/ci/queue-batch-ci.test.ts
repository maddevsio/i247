import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as dispatch from '../../src/ci/queue-ci.js';
import { queueBatchCi } from '../../src/ci/queue-batch-ci.js';
import { withQuietProgress } from '../../src/cli/command-progress.js';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
const green = nativeCiEvidence();
const candidate = { base: 'b'.repeat(40), merge: green.candidate_sha, members: [{ issue: 8, pr: 17, head: 'c'.repeat(40), base: 'b'.repeat(40), merge: green.candidate_sha, tree: 'd'.repeat(40) }] };
let config: ReturnType<typeof configuration>;
beforeEach(() => {
  config = configuration();
  Object.assign(config.projects.example.deliveryQueue, { ciPollIntervalMs: 100, ciWaitTimeoutMs: 250 });
  vi.useFakeTimers(); vi.setSystemTime(new Date(green.observed_at));
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(green);
  vi.spyOn(dispatch, 'dispatchCi').mockImplementation((_c, _p, _pr, _sha, _ref, initial) => initial!);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
it('uses the shared durable candidate dispatcher with synthetic identity and waits for its exact run', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...green, status: 'no-run', run: null });
  const waiting = queueBatchCi(config, 'example', candidate, 'i247-batch/test');
  expect(dispatch.dispatchCi).toHaveBeenCalledWith(config, 'example', 17, candidate.merge, 'i247-batch/test', expect.objectContaining({ status: 'no-run' }), 'candidate', true);
  await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toEqual(green);
});
it.each([false, true])('reuses pending CI without dispatch and honours quiet=%s', async quiet => {
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...green, status: 'pending' });
  const waiting = withQuietProgress(quiet, () => queueBatchCi(config, 'example', candidate, 'i247-batch/test'));
  await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toEqual(green);
  expect(dispatch.dispatchCi).not.toHaveBeenCalled();
  if (quiet) expect(process.stderr.write).not.toHaveBeenCalled();
  else expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('CI run 42'));
});
it.each(['success', 'failure'] as const)('returns terminal %s for the batch algorithm', async status => {
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...green, status });
  expect(await queueBatchCi(config, 'example', candidate, 'i247-batch/test')).toMatchObject({ status });
  expect(dispatch.dispatchCi).not.toHaveBeenCalled();
});
it.each(['cancelled', 'stale', 'unavailable'] as const)('refuses %s instead of attributing an unknown outcome to a PR', async status => {
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...green, status });
  await expect(queueBatchCi(config, 'example', candidate, 'i247-batch/test')).rejects.toThrow(`Batch CI ${status}`);
});
