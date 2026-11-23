import { afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { prepareMergeResult, mergeResultRef } from '../../src/delivery/merge-result.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const pair = { pr: 17, base: 'b'.repeat(40), head: 'a'.repeat(40) };
const merge = 'c'.repeat(40), tree = 'd'.repeat(40);
afterEach(() => vi.restoreAllMocks());
it('prepares a deterministic clean tuple and persists full evidence before publishing without touching the PR branch', () => {
  const temp = temporaryDirectory('merge-result-');
  try {
    vi.mocked(execFileSync).mockImplementation((_command, args) => args?.[0] === 'merge-tree' ? tree : merge);
    const publish = vi.fn<Parameters<typeof prepareMergeResult>[2]>((ref, sha) => {
      const plan: unknown = JSON.parse(fs.readFileSync(temp.path + '/' + fs.readdirSync(temp.path)[0], 'utf8'));
      expect(plan).toEqual({ ...pair, ref, merge: sha, tree });
    });
    const options = { root: temp.path, directory: temp.path, remote: 'https://forge.invalid/repo.git', timeout: 123 };
    expect(prepareMergeResult(pair, options, publish)).toBe(merge);
    expect(prepareMergeResult(pair, options, publish)).toBe(merge);
    expect(publish).toHaveBeenCalledWith('refs/i247/merge-result/pr-17/bbbbbbbbbbbb/aaaaaaaaaaaa', merge);
    expect(vi.mocked(execFileSync).mock.calls.filter(call => call[1]?.[0] === 'commit-tree')[0][1]).toEqual(['commit-tree', tree, '-p', pair.base, '-p', pair.head]);
    expect(vi.mocked(execFileSync).mock.calls.some(call => ['switch', 'checkout', 'merge', 'push'].includes(String(call[1]?.[0])))).toBe(false);
    publish.mockImplementation(() => { throw new Error('uncertain push'); });
    expect(() => prepareMergeResult(pair, options, publish)).toThrow('uncertain push');
    for (const error of [Object.assign(new Error('conflict'), { status: 1 }), new Error('failed fetch')]) {
      vi.mocked(execFileSync).mockImplementation((_command, args) => { if (args?.[0] === 'merge-tree') throw error; return merge; });
      expect(() => prepareMergeResult(pair, options, publish)).toThrow(error.message === 'conflict' ? 'Merge conflict: implementer merges base, resolves conflicts and republishes task-impl' : 'failed fetch');
    }
  } finally { temp.remove(); }
});
it('validates selectors before constructing the artifact namespace', () => {
  expect(mergeResultRef(pair)).toContain('pr-17');
  for (const invalid of [{ ...pair, pr: 0 }, { ...pair, head: 'short' }, { ...pair, base: '../branch' }]) expect(() => mergeResultRef(invalid)).toThrow();
});
