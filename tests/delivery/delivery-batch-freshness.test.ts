import { nativeCiEvidence } from '../fixtures/fixture.js';
import { add, edit, queueState } from '../fixtures/delivery-queue-fixture.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as ciOwner from '../../src/ci/ci.js';
import * as observation from '../../src/pr/pr-observation.js';
import { verifyBatchFreshness, type BatchDelivery } from '../../src/delivery/delivery-batch-freshness.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
let batch: BatchDelivery;
let responses: Map<string, unknown>;
const settings = () => observation.readinessForIssue(queueState.config.projects.example.githubReadiness!, 1);
const base = 'b'.repeat(40), head = 'a'.repeat(40), merge = 'c'.repeat(40), tree = 'd'.repeat(40);
const object = (sha: string, parents: string[], value = tree) => ({ sha, parents: parents.map(sha => ({ sha })), commit: { tree: { sha: value } } });
beforeEach(() => {
  const evidence = nativeCiEvidence();
  add(1); add(2);
  queueState.pulls.get(2)!.head.sha = '2'.repeat(40);
  edit(2, state => {
    state.progress!.sha = '2'.repeat(40);
    for (const decision of state.decisions) decision.sha = '2'.repeat(40);
    for (const request of state.requests) request.publication!.sha = '2'.repeat(40);
  });
  batch = { projectId: 'example', candidate: { base, merge, members: [{ issue: 1, pr: 1, head, base, merge, tree }] }, position: 0,
    ci: { ...evidence, candidate_sha: merge, tested_sha: merge }, expectedBase: base };
  responses = new Map<string, unknown>([
    ['', { default_branch: 'main' }],
    [`commits/${merge}`, object(merge, [base, head])],
    ['pulls/1', { state: 'open', head: { sha: head }, base: { ref: 'main' } }],
    ['branches/main', { commit: { sha: base } }],
  ]);
  const observe = observation.observePr;
  vi.spyOn(observation, 'observePr').mockImplementation((contract, number) => {
    const facts = observe(contract, number);
    const value = responses.get(`pulls/${number}`) as Partial<typeof facts.pull>;
    return { ...facts, pull: { ...facts.pull, ...value, head: { ...facts.pull.head, ...value?.head }, base: value && Object.hasOwn(value, 'base') && value.base === undefined ? undefined : { ...facts.pull.base!, ...value?.base } } };
  });
  vi.spyOn(observation, 'github').mockImplementation(path => {
    const key = path === `repos/${settings().repository}` ? '' : path.slice(`repos/${settings().repository}/`.length);
    if (!responses.has(key)) throw new Error('unexpected observation: ' + key);
    return responses.get(key);
  });
  vi.spyOn(ciOwner, 'ciSnapshot').mockImplementation(() => batch.ci);
});

it('verifies the full composition, live base and exact candidate attempt before merging', () => {
  expect(verifyBatchFreshness(settings(), 1, head, batch)).toEqual({ base, merge });
  expect(ciOwner.ciSnapshot).toHaveBeenCalledWith(settings(), { sha: merge, mode: 'head', run: String(batch.ci.run!.id) });
});

it('accepts the next PR only after the actual preceding merge has the tested prefix tree', () => {
  const second = appendSecondMember();
  batch.position = 1; batch.expectedBase = 'e'.repeat(40);
  responses.set(`commits/${batch.expectedBase}`, object(batch.expectedBase, [base, head]));
  responses.set('branches/main', { commit: { sha: batch.expectedBase } });
  expect(verifyBatchFreshness(settings(), 2, second.head, batch)).toEqual({ base: batch.expectedBase, merge: second.merge });
  responses.set(`commits/${batch.expectedBase}`, object(batch.expectedBase, [base, head], base));
  expect(() => verifyBatchFreshness(settings(), 2, second.head, batch)).toThrow('prefix tree mismatch');
});

it('refuses changed members, composition and live base', () => {
  for (const changed of [{ ...batch, position: 1 }, { ...batch, candidate: { ...batch.candidate, merge: base } }]) {
    expect(() => verifyBatchFreshness(settings(), 1, head, changed)).toThrow('member identity');
  }
  expect(() => verifyBatchFreshness(settings(), 2, head, batch)).toThrow('member identity');
  expect(() => verifyBatchFreshness(settings(), 1, base, batch)).toThrow('member identity');
  responses.set(`commits/${merge}`, object(merge, [head, base]));
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('composition identity');
  responses.set(`commits/${merge}`, object(merge, [base, head]));
  responses.set('branches/main', { commit: { sha: head } });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('base moved');
});

it('refuses red, changed-attempt and wrong-object CI observations', () => {
  for (const changed of [{ ...batch.ci, status: 'failure' as const }, { ...batch.ci, tested_sha: base },
    { ...batch.ci, run: { ...batch.ci.run!, run_attempt: batch.ci.run!.run_attempt + 1 } }]) {
    vi.mocked(ciOwner.ciSnapshot).mockReturnValueOnce(changed);
    expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('no longer green');
  }
});

it.each(['prefix-base', 'object', 'parent-count', 'head-parent', 'tree'])('refuses a changed %s in the tested composition', field => {
  const value = object(merge, [base, head]);
  if (field === 'prefix-base') batch.candidate.members[0].base = head;
  if (field === 'object') value.sha = head;
  if (field === 'parent-count') value.parents.pop();
  if (field === 'head-parent') value.parents[1].sha = base;
  if (field === 'tree') value.commit.tree.sha = base;
  responses.set(`commits/${merge}`, value);
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('composition identity');
});

it('refuses a first member bound to a different initial base even when the live branch matches it', () => {
  batch.expectedBase = head;
  responses.set('branches/main', { commit: { sha: head } });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('base moved');
  vi.mocked(ciOwner.ciSnapshot).mockReturnValueOnce({ ...batch.ci, run: null });
  batch.expectedBase = base; responses.set('branches/main', { commit: { sha: base } });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('no longer green');
});

it('refuses a retargeted PR even when its head is unchanged', () => {
  responses.set('pulls/1', { state: 'open', head: { sha: head }, base: { ref: 'other' } });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('live member');
});

it('refuses the first merge when a later live head no longer matches the tested cohort', () => {
  appendSecondMember();
  responses.set('pulls/2', { state: 'open', head: { sha: 'f'.repeat(40) }, base: { ref: 'main' } });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('live member #2 changed');
});

it('refuses the first merge when a later member loses a required decision', () => {
  appendSecondMember();
  edit(2, state => { state.decisions[0].revokedAt = '2026-11-11T00:00:00Z'; });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('no longer decided');
});

it('refuses incomplete member base and assignment observations', () => {
  responses.set('pulls/1', { base: undefined });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('live member');
  responses.set('pulls/1', { base: { sha: base, ref: 'main' } });
  edit(1, state => { state.assignment = null; });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow('live member');
});

it('preserves an unknown decision-policy error as uncertainty', () => {
  edit(1, state => { state.decisions[0].revokedAt = '2026-11-11T00:00:00Z'; state.decisionAssignments[0].role = 'removed-role'; });
  expect(() => verifyBatchFreshness(settings(), 1, head, batch)).toThrow(TypeError);
});

function appendSecondMember() {
  const second = { issue: 2, pr: 2, head: '2'.repeat(40), base: merge, merge: '3'.repeat(40), tree };
  batch.candidate.members.push(second); batch.candidate.merge = second.merge; batch.ci.tested_sha = second.merge;
  responses.set(`commits/${second.merge}`, object(second.merge, [merge, second.head]));
  responses.set('pulls/2', { state: 'open', head: { sha: second.head }, base: { ref: 'main' } });
  return second;
}
