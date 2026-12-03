import { add, queueState, run } from '../fixtures/delivery-queue-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import * as ci from '../../src/ci/ci.js';
import * as api from '../../src/ci/ci-api.js';
import { readBodyState } from '../../src/publication/github-body.js';

function mergedCandidate() {
  add(1);
  const project = queueState.config;
  project.delivery = { ...project.delivery, freshness: 'merge-result' };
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

it('finishes an already-merged PR whose issue is still open without requesting merge CI', async () => {
  const f = mergedCandidate();
  expect(await run()).toMatchObject({ delivered: 1, skipped: 0 });
  expect(queueState.issues.get(1)!.state).toBe('closed');
  expect(state().delivery).toMatchObject({ pr: 1, sha: f.pull.head.sha });
  expect(state().deliveryVerification).toMatchObject({ status: 'unknown', expectedBase: null });
  expect(f.warning).toHaveBeenCalledWith(expect.stringContaining('Full main-push CI runs'));
  expect(f.observe).not.toHaveBeenCalled();
  expect(queueState.dispatches).toEqual([]);
  expect(queueState.merged).toEqual([]);
});

it('retains post-merge recovery evidence across closure failure and explicit retry', async () => {
  const f = mergedCandidate();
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

it('recovers an already merged head-based delivery using the original exact CI', async () => {
  add(1);
  const project = queueState.config;
  project.delivery.freshness = 'head-contains-base';
  project.githubReadiness!.delivery = project.delivery;
  const pull = queueState.pulls.get(1)!;
  Object.assign(pull, { merged: true, state: 'closed' });
  expect(await run()).toMatchObject({ delivered: 1, skipped: 0 });
  expect(queueState.issues.get(1)!.state).toBe('closed');
  expect(state().delivery).toMatchObject({ pr: 1, sha: pull.head.sha });
  expect(queueState.dispatches).toEqual([]);
  expect(queueState.merged).toEqual([]);
});
