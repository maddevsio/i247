import { githubCommitResponse } from '../fixtures/github-commit-response.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import { canonicalState, githubFixture } from '../fixtures/github-fixture.js';
import { candidateSha as head, nativeCiEvidence } from '../fixtures/fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import * as verification from '../../src/delivery/github-delivery-verification.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
const merge = 'c'.repeat(40), commit = 'e'.repeat(40);
let parent: string;
let unavailable: boolean;
let observedSha: string | undefined;
const settings = () => readinessForIssue(f.config.githubReadiness!, 8);
const pull = () => ({ ...f.pull, merged: true, mergeCommit: commit });
const prepare = () => verification.prepareDeliveryMerge(settings(), 17, head);
const verify = () => verification.verifyDeliveryMerge(settings(), 17, pull()).evidence;
const writes = () => f.calls.filter(call => call.patch).length;
beforeEach(() => {
  f = githubFixture(); parent = head; unavailable = false; observedSha = undefined;
  f.pull.base.sha = head;
  f.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), identity: 'merge-result', pr: '17', tested_sha: merge, base_sha: head });
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (String(args?.[1]).includes('/commits/')) {
      if (unavailable) throw new Error('parent read unavailable');
      return JSON.stringify(githubCommitResponse(observedSha ?? String(args![1]).split('/').at(-1)!, [parent], head));
    }
    return transport(command, args, options);
  });
});
afterEach(() => vi.restoreAllMocks());

it('saves the exact observed tuple before merge and retains matched evidence on retry', () => {
  prepare();
  expect(f.state().delivery).toBeUndefined();
  expect(f.state().deliveryVerification).toMatchObject({ pr: 17, head, expectedBase: head, testedMerge: merge, status: 'pending' });
  const future = f.state();
  future.deliveryVerification!['extension'] = { retained: true };
  f.setState(future);
  const pendingWrites = writes();
  prepare(); expect(writes()).toBe(pendingWrites);
  expect(verify()).toMatchObject({ status: 'matched', expectedBase: head, actualParent: head, mergeCommit: commit, warning: null });
  const saved = f.state().deliveryVerification;
  expect(saved!['extension']).toEqual({ retained: true });
  const doneWrites = writes();
  parent = 'd'.repeat(40);
  expect(verify()).toMatchObject({ status: 'matched', expectedBase: head });
  expect(f.state().deliveryVerification).toEqual(saved);
  expect(writes()).toBe(doneWrites);
  expect(process.stderr.write).not.toHaveBeenCalled();
});

it('warns and records a raced parent without replacing the original observed base on retry', () => {
  prepare(); parent = 'd'.repeat(40);
  const result = verify();
  expect(result).toMatchObject({ status: 'mismatch', expectedBase: head, actualParent: parent });
  expect(result.warning).toContain('Full main-push CI runs');
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('WARNING: merged PR #17'));
  expect(f.state().deliveryVerification).toMatchObject(result);
  expect(verify()).toEqual(result);
});

it('returns the issue state observed in the verification write readback', () => {
  prepare();
  f.afterWrite(() => { f.issues.get(8)!.state = 'closed'; });
  const result = verification.verifyDeliveryMerge(settings(), 17, pull());
  expect(result).toMatchObject({ evidence: { status: 'matched' }, issue: { state: 'closed', body: f.issues.get(8)!.body } });
});

it.each(['pr', 'head', 'base', 'merge', 'status'])('replaces an older pending %s binding only after a fresh observation', field => {
  prepare(); const state = f.state(); const saved = state.deliveryVerification!;
  if (field === 'pr') saved.pr = 18;
  if (field === 'head') saved.head = 'd'.repeat(40);
  if (field === 'base') saved.expectedBase = 'd'.repeat(40);
  if (field === 'merge') saved.testedMerge = 'd'.repeat(40);
  if (field === 'status') saved.status = 'matched';
  f.setState(state); prepare();
  expect(f.state().deliveryVerification).toMatchObject({ pr: 17, head, expectedBase: head, testedMerge: merge, status: 'pending' });
});

it.each(['pr', 'head', 'absent'])('never borrows observed base evidence from a different %s', field => {
  prepare(); const state = f.state();
  if (field === 'pr') state.deliveryVerification!.pr = 18;
  if (field === 'head') state.deliveryVerification!.head = 'd'.repeat(40);
  if (field === 'absent') delete state.deliveryVerification;
  f.setState(state);
  expect(verify()).toMatchObject({ status: 'unknown', expectedBase: null, actualParent: head, testedMerge: null });
});

it('reports unavailable/missing commit parents and preserves uncertainty across retries', () => {
  prepare(); unavailable = true;
  expect(verify()).toMatchObject({ status: 'unknown', expectedBase: head, actualParent: null });
  const different = { ...pull(), mergeCommit: 'f'.repeat(40) };
  unavailable = false;
  expect(verify().status).toBe('matched');
  expect(verification.verifyDeliveryMerge(settings(), 17, different).evidence.status).toBe('matched');
  expect(verification.verifyDeliveryMerge(settings(), 17, { ...pull(), mergeCommit: undefined }).evidence).toMatchObject({ status: 'unknown', mergeCommit: null, actualParent: null });
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('commit unknown'));
});

it('treats a commit response for a different SHA as unverified', () => {
  prepare();
  observedSha = merge;
  expect(verify()).toMatchObject({ status: 'unknown', expectedBase: head, actualParent: null });
});

it('keeps legacy freshness free of new delivery evidence writes', () => {
  f.config.githubReadiness!.delivery = { freshness: 'head-contains-base' };
  prepare();
  expect(f.state().deliveryVerification).toBeUndefined();
  expect(writes()).toBe(0);
});

it('makes uncertain post-merge persistence explicitly retryable without changing the saved base', () => {
  prepare(); parent = 'd'.repeat(40);
  let fail = true;
  f.afterWrite(endpoint => { if (!(endpoint.endsWith('/issues/8') && fail)) {
    return;
  }

  fail = false; throw new Error('write outcome uncertain'); });
  expect(verify).toThrow('write outcome uncertain');
  expect(f.state().deliveryVerification?.status).toBe('mismatch');
  const saved = f.state().deliveryVerification;
  expect(verify()).toMatchObject({ status: 'mismatch', expectedBase: head });
  expect(f.state().deliveryVerification).toEqual(saved);
});

it('keeps missing commit readback uncertain and verifies it on an explicit complete retry', () => {
  prepare();
  expect(verification.verifyDeliveryMerge(settings(), 17, { ...pull(), mergeCommit: null }).evidence).toMatchObject({ status: 'unknown', expectedBase: head, actualParent: null });
  expect(verify()).toMatchObject({ status: 'matched', expectedBase: head, actualParent: head });
});

it('rejects malformed parent evidence and unmanaged recovery state', () => {
  prepare(); parent = 'not-a-sha';
  expect(verify()).toMatchObject({ status: 'unknown', actualParent: null });
  f.issues.get(8)!.body = 'Unmanaged issue';
  expect(verify).toThrow('managed issue metadata');
  expect(f.issues.get(8)!.body).toBe('Unmanaged issue');
});

it('reports a delivered tree mismatch as a safety occurrence even when the base parent matches', () => {
  prepare();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (String(args?.[1]).endsWith(`/commits/${commit}`)) return JSON.stringify(githubCommitResponse(commit, [head], commit));
    return transport(command, args, options);
  });
  const result = verify();
  expect(result).toMatchObject({ status: 'mismatch', actualParent: head, testedTree: head, actualTree: commit });
  expect(result.warning).toContain('finding in maddevsio/i247');
  expect(result.warning).toContain('https://github.com/maddevsio/i247/issues?q=label%3Afinding');
  expect(result.warning).not.toContain('#148');
  expect(result.warning).toContain(`delivered tree ${commit}, tested tree ${head}`);
  expect(result.warning).toContain('no auto-revert');
  expect(verify()).toEqual(result);
});

it('routes a safety occurrence to the selected project finding inventory, not this installation', () => {
  f.config.githubReadiness!.repository = 'acme/warehouse';
  f.config.githubReadiness!.ciSource!.repository = 'acme/warehouse';
  const state = canonicalState();
  state.issue = 'https://github.com/acme/warehouse/issues/8';
  state.requests = [];
  f.setState(state);
  prepare(); parent = 'd'.repeat(40);
  const result = verify();
  expect(result).toMatchObject({ status: 'mismatch', expectedBase: head, actualParent: parent });
  expect(result.warning).toContain('finding in acme/warehouse');
  expect(result.warning).toContain('https://github.com/acme/warehouse/issues?q=label%3Afinding');
  expect(result.warning).not.toContain('maddevsio/i247');
  expect(result.warning).not.toMatch(/#14[78]/);
});

it('reobserves legacy matched records that lack tree proof and keeps missing tested objects unknown', () => {
  prepare(); const state = f.state();
  Object.assign(state.deliveryVerification!, { status: 'matched', mergeCommit: commit });
  f.setState(state);
  expect(verify()).toMatchObject({ status: 'matched', actualTree: head, testedTree: head });
  prepare();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (String(args?.[1]).endsWith(`/commits/${merge}`)) throw new Error('tested object unavailable');
    return transport(command, args, options);
  });
  expect(verify()).toMatchObject({ status: 'unknown', actualTree: head, testedTree: null });
});

it('uses recorded REST commit.tree nesting and refuses a fabricated top-level tree', () => {
  prepare();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  let fabricated = false;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (!String(args?.[1]).includes('/commits/')) return transport(command, args, options);
    const sha = String(args![1]).split('/').at(-1)!;
    return JSON.stringify(fabricated ? { sha, tree: { sha: head }, parents: [{ sha: head }] } : githubCommitResponse(sha, [head]));
  });
  expect(verify()).toMatchObject({ status: 'matched', actualTree: '905e3c91ab87fe1f1165f945cd2f3191ac847e69', testedTree: '905e3c91ab87fe1f1165f945cd2f3191ac847e69' });
  prepare(); fabricated = true;
  expect(verify()).toMatchObject({ status: 'unknown', actualTree: null, testedTree: null });
});
