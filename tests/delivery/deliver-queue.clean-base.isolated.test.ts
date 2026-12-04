import { add, edit, interceptQueueGit, queueState, run, runWithTimers, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { execFileSync } from 'node:child_process';
import { deliverCandidate } from '../../src/delivery/delivery.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { cleanBaseCi, requireCarriedCi } from '../../src/ci/clean-base-ci.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';


const sourceHead = 'c'.repeat(40);
const sourceBase = 'd'.repeat(40);
const tree = 'e'.repeat(40);

function scenario() {
  add(1);
  const config = queueState.config;
  const pull = queueState.pulls.get(1)!;
  Object.assign(config.delivery, { carryCiAcrossCleanBaseMerge: true, freshness: 'head-contains-base' });
  config.githubReadiness!.delivery = config.delivery;
  const evidence = nativeCiEvidence();
  const missing = { ...evidence, status: 'no-run' as const, run: null };
  vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => request.sha === sourceHead
    ? { ...evidence, candidate_sha: sourceHead, tested_sha: sourceHead }
    : missing);
  interceptQueueGit(args => {
    if (args[0] !== '--no-replace-objects') return undefined;
    if (args[1] === 'show') return `${sourceHead} ${queueState.liveBase}`;
    if (args[1] === 'merge-base') return sourceBase;
    if (args[1] === 'diff') return args.includes(sourceHead) ? 'task.md\0' : 'base.md\0';
    if (args[1] === 'diff-tree') return 'immutable patch';
    return tree;
  });
  const settings = () => readinessForIssue({ ...config.githubReadiness!, root: config.root }, 1);
  const check = (current: ReturnType<typeof ci.ciSnapshot> | null = missing) => {
    const contract = settings();
    return cleanBaseCi(contract, observePr(contract, 1), current);
  };
  return { config, pull, evidence, settings, check };
}

it.each(['carried', 'exact'])('delivers using %s CI without a new dispatch', async mode => {
  const { evidence } = scenario();
  if (mode === 'exact') vi.mocked(ci.ciSnapshot).mockReturnValue(evidence);
  await withQueueRoot(async () => {
    const result = await runWithTimers(() => run());
    expect(result, JSON.stringify(result)).toMatchObject({ delivered: 1, skipped: 0 });
    expect(queueState.dispatches).toEqual([]);
    expect(queueState.merged).toEqual([1]);
  });
});

it('requires opt-in, missing exact CI and current decisions before observing a source run', () => {
  const { config, pull, evidence, check } = scenario();
  config.delivery.carryCiAcrossCleanBaseMerge = false;
  expect(check()).toBeNull();
  config.delivery.carryCiAcrossCleanBaseMerge = true;
  expect(check(null)).toBeNull();
  expect(check(evidence)).toBeNull();
  pull.merged = true;
  expect(check()).toBeNull();
  pull.merged = false;
  config.delivery.freshness = 'merge-result';
  expect(check()).toBeNull();
  config.delivery.freshness = 'head-contains-base';
  const root = config.root;
  config.root = '';
  expect(check()).toBeNull();
  config.root = root;
  edit(1, state => { state.decisions[0].sha = sourceHead; });
  expect(check()).toBeNull();
  expect(ci.ciSnapshot).not.toHaveBeenCalled();
});

it('retains source identity and rechecks the proof basis at the merge boundary', () => {
  const { check, pull, settings } = scenario();
  const result = check();
  expect(result).toMatchObject({ candidate_sha: candidateSha, tested_sha: sourceHead, cleanBase: { sourceHead, sourceBase } });
  const checkWrite = () => requireCarriedCi(settings(), 1, candidateSha, result!.cleanBase!);
  expect(checkWrite).not.toThrow();
  pull.draft = true;
  expect(checkWrite).toThrow('Candidate or decisions changed');
  pull.draft = false;
  pull.state = 'closed';
  expect(checkWrite).toThrow('Candidate or decisions changed');
  pull.state = 'open';
  pull.head.sha = sourceHead;
  expect(checkWrite).toThrow('Candidate or decisions changed');
  pull.head.sha = candidateSha;
  pull.base.ref = 'retired';
  expect(check()).toBeNull();
  expect(checkWrite).toThrow('Base moved');
  pull.base.ref = 'main';
  queueState.behind.add(1);
  expect(check()).toBeNull();
  expect(checkWrite).toThrow('Base moved');
  queueState.behind.clear();
  queueState.liveBase = 'f'.repeat(40);
  expect(checkWrite).toThrow('Base moved');
  edit(1, state => { state.decisions[0].sha = sourceHead; });
  expect(checkWrite).toThrow('Candidate or decisions changed');
});

it('requires Git proof and a completed exact source run', () => {
  const { evidence, check } = scenario();
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...evidence, status: 'failure' });
  expect(check()).toBeNull();
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(evidence);
  expect(check()).toBeNull();
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...evidence, tested_sha: sourceHead, run: null });
  expect(check()).toBeNull();
  interceptQueueGit(args => args[0] === '--no-replace-objects' ? '' : undefined);
  expect(check()).toBeNull();
});

it.each([
  ['merge-tree', 'f'.repeat(40)],
  ['show', `${sourceHead} ${'b'.repeat(40)} ${sourceBase}`],
  ['diff', ''],
])('refuses inconclusive Git output from %s', (operation, response) => {
  const { check } = scenario();
  interceptQueueGit(args => args[0] === '--no-replace-objects' && args[1] === operation ? response : undefined);
  expect(check()).toBeNull();
});

const mergeCommit = '9'.repeat(40);

function externallyMerged() {
  const fixture = scenario();
  const { pull } = fixture;
  Object.assign(pull, { merged: true, state: 'closed', merge_commit_sha: mergeCommit });
  queueState.liveBase = 'f'.repeat(40);
  const base = pull.base.sha;
  interceptQueueGit(args => {
    if (args[0] !== '--no-replace-objects' || args[1] !== 'show') return undefined;
    return args.includes(mergeCommit) ? `${base} ${candidateSha}` : `${sourceHead} ${base}`;
  });
  return fixture;
}

it('recovers external delivery with prior CI and a historical pre-merge base', async () => {
  const fixture = externallyMerged();
  const issue = queueState.issues.get(1)!;
  const result = await run();
  expect(result, JSON.stringify(result)).toMatchObject({ delivered: 1, skipped: 0 });
  expect(issue.state).toBe('closed');
  expect(readBodyState(issue.body, issue.html_url)?.delivery).toMatchObject({ pr: 1, sha: candidateSha });
  const recorded = issue.body;
  expect(deliverMerged(fixture)).toMatchObject({ merged: true, closed: true });
  expect(issue.body).toBe(recorded);
  expect(queueState.dispatches).toEqual([]);
  expect(queueState.merged).toEqual([]);
});

it.each(['different head', 'extra parent', 'different tree', 'missing base', 'missing merge', 'overlap', 'missing decision'])('refuses external recovery with %s', async problem => {
  externallyMerged();
  if (problem === 'missing decision') edit(1, state => { state.decisions[0].sha = sourceHead; });
  interceptQueueGit(args => {
    if (args[0] !== '--no-replace-objects') return undefined;
    if (problem === 'different head' && args.includes(mergeCommit)) return `${queueState.liveBase} ${sourceHead}`;
    if (problem === 'extra parent' && args.includes(mergeCommit)) return `${queueState.liveBase} ${candidateSha} ${sourceHead}`;
    if (problem === 'different tree' && args.includes(`${mergeCommit}^{tree}`)) return '7'.repeat(40);
    if (problem === 'missing merge' && args.includes(mergeCommit)) throw new Error('missing merge object');
    if (problem === 'missing base' && args[1] === 'merge-base') throw new Error('missing base object');
    if (problem === 'overlap' && args[1] === 'diff') return 'task.md\0';
    return undefined;
  });
  const issue = queueState.issues.get(1)!;
  expect(await run(undefined, [1])).toMatchObject({ delivered: 0, skipped: 1 });
  expect(issue.state).toBe('open');
  expect(readBodyState(issue.body, issue.html_url)?.delivery).toBeUndefined();
  expect(queueState.dispatches).toEqual([]);
  expect(queueState.merged).toEqual([]);
});

function deliverMerged(fixture: ReturnType<typeof externallyMerged>, cachedCarry = false) {
  const missing = { ...fixture.evidence, status: 'no-run' as const, run: null };
  const snapshot = cachedCarry ? { ...fixture.evidence, cleanBase: { sourceHead, sourceBase, base: 'b'.repeat(40) } } : missing;
  return deliverCandidate(fixture.settings(), 1, { ci: new Map([[candidateSha, snapshot]]), briefs: new Map(), scopedDelivery: true });
}

it('checks required worker evidence before closing an externally merged candidate', () => {
  const fixture = externallyMerged();
  edit(1, state => { state.progress!.sha = sourceBase; });
  expect(() => deliverMerged(fixture)).toThrow('Merged recovery blocked');
  expect(queueState.issues.get(1)!.state).toBe('open');
});

it('refuses a contradictory merge SHA on readback', () => {
  const fixture = externallyMerged();
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const result = transport(command, args, options);
    return command === 'gh' && args?.includes('repos/maddevsio/i247/pulls/1')
      ? JSON.stringify({ ...fixture.pull, merge_commit_sha: '8'.repeat(40) }) : result;
  });
  expect(() => deliverMerged(fixture, true)).toThrow('Merge readback failed');
  expect(queueState.issues.get(1)!.state).toBe('open');
});
