import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { candidateTitle, verifyCandidate } from '../../src/ci/ci-identity.js';
import { candidateSha } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

it('generates title inputs from actual identity and rejects malformed selectors', () => {
  expect(candidateTitle(candidateSha, 'feature', '39')).toEqual({ candidate_short_sha: 'aaaaaaa', candidate_ref: 'feature', candidate_pr: '39' });
  expect(candidateTitle(candidateSha, 'main').candidate_pr).toBe('');
  for (const args of [['short', 'main'], [candidateSha, ''], [candidateSha, 'line\nbreak'], [candidateSha, 'main', '0']]) {
    expect(() => candidateTitle(args[0], args[1], args[2])).toThrow('Invalid candidate title');
  }
});

it('checks full SHA, title inputs and actual PR before installing, with honest non-PR fallback', () => {
  const env = { GITHUB_SHA: candidateSha, GITHUB_EVENT_NAME: 'workflow_dispatch', EXPECTED_SHA: candidateSha,
    GITHUB_REF_NAME: 'feature', GITHUB_REPOSITORY: 'owner/repo', CANDIDATE_PR: '39', CANDIDATE_SHORT_SHA: 'aaaaaaa', CANDIDATE_REF: 'feature' };
  const pull = { number: 39, state: 'open', head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'owner/repo' } } };
  const read = vi.fn(() => pull);
  verifyCandidate(env, candidateSha, read);
  expect(read).toHaveBeenCalledWith('owner/repo', '39');
  for (const sha of ['short', 'b'.repeat(40)]) expect(() => verifyCandidate(env, sha, read)).toThrow('SHA mismatch');
  for (const change of [{ EXPECTED_SHA: 'old' }, { CANDIDATE_SHORT_SHA: 'wrong' }, { CANDIDATE_REF: 'other' }]) {
    expect(() => verifyCandidate({ ...env, ...change }, candidateSha, read)).toThrow('mismatch');
  }
  for (const change of [{ number: 40 }, { state: 'closed' }, { head: { ...pull.head, sha: 'old' } },
    { head: { ...pull.head, ref: 'other' } }, { head: { ...pull.head, repo: { full_name: 'foreign/repo' } } }]) {
    expect(() => verifyCandidate(env, candidateSha, () => ({ ...pull, ...change }))).toThrow('PR mismatch');
  }
  verifyCandidate({ ...env, CANDIDATE_PR: '' }, candidateSha, read);
  verifyCandidate({ GITHUB_SHA: candidateSha, GITHUB_EVENT_NAME: 'push' }, candidateSha, read);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify(pull) } as ReturnType<typeof spawnSync>);
  verifyCandidate(env, candidateSha);
  for (const output of [{ status: 1 }, { status: 0, error: new Error('timeout') }]) {
    vi.mocked(spawnSync).mockReturnValueOnce(output as ReturnType<typeof spawnSync>);
    expect(() => verifyCandidate(env, candidateSha)).toThrow('PR identity observation unavailable');
  }
});

it('checks out and validates the merge candidate without confusing it with the run head', () => {
  const merge = 'c'.repeat(40), base = 'b'.repeat(40);
  const env = { GITHUB_SHA: candidateSha, GITHUB_EVENT_NAME: 'workflow_dispatch', EXPECTED_SHA: candidateSha,
    EXPECTED_MERGE: merge, EXPECTED_BASE: base, MERGE_SHORT_SHA: 'ccccccc', BASE_SHORT_SHA: 'bbbbbbb', GITHUB_REF_NAME: 'feature', GITHUB_REPOSITORY: 'owner/repo',
    CANDIDATE_PR: '39', CANDIDATE_SHORT_SHA: 'aaaaaaa', CANDIDATE_REF: 'feature' };
  const pull = { number: 39, state: 'open', base: { sha: base, ref: 'main' }, merge_commit_sha: merge,
    head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'owner/repo' } } };
  vi.mocked(spawnSync).mockImplementation((command, args) => ({ status: 0, stdout: command === 'gh' ? JSON.stringify({ commit: { sha: base } }) : args?.[0] === 'show' ? `${base} ${candidateSha}\n${merge}` : merge }) as ReturnType<typeof spawnSync>);
  verifyCandidate(env, merge, () => pull);
  verifyCandidate({ ...env, MERGE_SHORT_SHA: undefined, BASE_SHORT_SHA: undefined }, merge, () => pull);
  verifyCandidate({ ...env, GITHUB_SHA: base, GITHUB_REF_NAME: 'main' }, merge, () => pull);
  expect(() => verifyCandidate({ ...env, CANDIDATE_REF: 'other' }, merge, () => pull)).toThrow('PR mismatch');
  verifyCandidate(env, merge, () => ({ ...pull, base: { sha: candidateSha, ref: 'main' }, merge_commit_sha: base }));
  vi.mocked(spawnSync).mockImplementation((command, args) => ({ status: 0, stdout: command === 'gh' ? JSON.stringify({ commit: { sha: candidateSha } }) : args?.[0] === 'show' ? `${base} ${candidateSha}\n${merge}` : merge }) as ReturnType<typeof spawnSync>);
  for (const RUNNER_LANE of ['ordinary', undefined]) {
    vi.mocked(spawnSync).mockClear();
    verifyCandidate({ ...env, RUNNER_LANE }, merge, () => pull);
    expect(vi.mocked(spawnSync).mock.calls.every(([command]) => command === 'git')).toBe(true);
  }
  expect(() => verifyCandidate({ ...env, RUNNER_LANE: 'candidate' }, merge, () => pull)).toThrow('current base mismatch');
  for (const change of [{ EXPECTED_SHA: '' }, { EXPECTED_BASE: undefined }, { EXPECTED_BASE: '' }, { EXPECTED_MERGE: candidateSha },
    { GITHUB_SHA: 'd'.repeat(40) }, { GITHUB_EVENT_NAME: 'push' }]) {
    expect(() => verifyCandidate({ ...env, ...change }, merge, () => pull)).toThrow('SHA mismatch');
  }
  for (const change of [{ CANDIDATE_PR: '' }, { CANDIDATE_SHORT_SHA: 'wrong' }, { MERGE_SHORT_SHA: '' }, { BASE_SHORT_SHA: 'wrong' }]) {
    expect(() => verifyCandidate({ ...env, ...change }, merge, () => pull)).toThrow('title mismatch');
  }
  expect(() => verifyCandidate(env, merge, () => ({ ...pull, head: { ...pull.head, sha: base } })))
    .toThrow(`Merge candidate PR mismatch: expected head ${candidateSha}; observed ${base}`);
  for (const change of [{ number: 40 }, { state: 'closed' },
    { head: { ...pull.head, ref: 'other' } }, { head: { ...pull.head, repo: { full_name: 'fork/repo' } } }]) {
    expect(() => verifyCandidate(env, merge, () => ({ ...pull, ...change }))).toThrow('PR mismatch');
  }
});
