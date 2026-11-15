import { add, queueState, run } from '../fixtures/delivery-queue-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import * as ci from '../../src/ci/ci.js';
import * as api from '../../src/ci/ci-api.js';
import { readBodyState } from '../../src/github/github-body.js';

function mergedCandidate(max: number) {
  add(1);
  const project = queueState.config.projects.example;
  project.delivery = { freshness: 'merge-result', batch: { max } };
  project.githubReadiness!.delivery = project.delivery;
  const pull = queueState.pulls.get(1)!;
  Object.assign(pull, { merged: true, state: 'closed', merge_commit_sha: 'c'.repeat(40) });
  vi.mocked(ci.ciSnapshot).mockRestore();
  const observe = vi.spyOn(api, 'ciApi').mockImplementation(() => { throw new Error('No CI read is needed after merge'); });
  const warning = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  return { pull, observe, warning };
}
const state = () => readBodyState(queueState.issues.get(1)!.body, queueState.issues.get(1)!.html_url)!;
afterEach(() => vi.restoreAllMocks());

it.each([1, 3])('finishes an already-merged PR without requesting CI with batch max %i', async max => {
  const f = mergedCandidate(max);
  expect(await run()).toMatchObject({ delivered: 1, skipped: 0 });
  expect(queueState.issues.get(1)!.state).toBe('closed');
  expect(state().delivery).toMatchObject({ pr: 1, sha: f.pull.head.sha });
  expect(state().deliveryVerification).toMatchObject({ status: 'unknown', expectedBase: null });
  expect(f.warning).toHaveBeenCalledWith(expect.stringContaining('Full main-push CI runs'));
  expect(f.observe).not.toHaveBeenCalled();
  expect(queueState.dispatches).toEqual([]);
  expect(queueState.merged).toEqual([]);
});

it.each([1, 3])('retains recovery evidence across closure failure and retry with batch max %i', async max => {
  const f = mergedCandidate(max);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  let fail = true;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] === 'issue' && fail) { fail = false; throw new Error('closure failed'); }
    return transport(command, args, options);
  });
  expect(await run()).toMatchObject({ delivered: 0, skipped: 1 });
  expect(queueState.issues.get(1)!.state).toBe('open');
  const recorded = state().deliveryVerification;
  expect(recorded?.status).toBe('unknown');
  expect(await run()).toMatchObject({ delivered: 1, skipped: 0 });
  expect(state().deliveryVerification).toEqual(recorded);
  expect(queueState.issues.get(1)!.state).toBe('closed');
  expect(f.observe).not.toHaveBeenCalled();
  expect(queueState.merged).toEqual([]);
});
