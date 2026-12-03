import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { verifyMergeCheckout } from '../../src/ci/ci-merge-identity.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const base = 'b'.repeat(40), head = 'a'.repeat(40), tree = 'd'.repeat(40);
const env = { GITHUB_REPOSITORY: 'owner/repo', EXPECTED_BASE: base, EXPECTED_SHA: head, RUNNER_LANE: 'candidate' };
afterEach(() => vi.restoreAllMocks());
it('requires the live base, ordered full parents and a clean recomputed tree before CI installation', () => {
  const boundary = (branch = base, parents = `${base} ${head}`, computed = tree) => vi.mocked(spawnSync).mockImplementation((command, args) => {
    const checkout = args?.[0] === 'show' ? `${parents}\n${tree}` : computed;
    const stdout = command === 'gh' ? JSON.stringify({ commit: { sha: branch } }) : checkout;
    return { status: 0, stdout } as ReturnType<typeof spawnSync>;
  });
  boundary(); verifyMergeCheckout(env, 'main');
  boundary(head); expect(() => verifyMergeCheckout(env, 'main')).toThrow('current base mismatch');
  boundary(base, `${head} ${base}`); expect(() => verifyMergeCheckout(env, 'main')).toThrow('parents mismatch');
  boundary(base, `${base} ${head}`, base); expect(() => verifyMergeCheckout(env, 'main')).toThrow('tree mismatch');
  for (const failure of [{ status: 1 }, { status: 0, error: new Error('timeout') }]) {
    vi.mocked(spawnSync).mockReturnValue(failure as ReturnType<typeof spawnSync>);
    expect(() => verifyMergeCheckout(env, 'main')).toThrow('observation unavailable');
  }
});

it('still rejects incorrect dispatched parents and trees in the ordinary lane', () => {
  const ordinary = { ...env, RUNNER_LANE: 'ordinary' };
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: `${head} ${base}\n${tree}` } as ReturnType<typeof spawnSync>);
  expect(() => verifyMergeCheckout(ordinary, 'main')).toThrow('parents mismatch');
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 0, stdout: `${base} ${head}\n${tree}` } as ReturnType<typeof spawnSync>)
    .mockReturnValueOnce({ status: 0, stdout: base } as ReturnType<typeof spawnSync>);
  expect(() => verifyMergeCheckout(ordinary, 'main')).toThrow('tree mismatch');
});
