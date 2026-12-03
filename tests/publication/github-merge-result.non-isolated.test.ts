import { execFileSync } from 'node:child_process';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as processBoundary from '../../src/github/process.js';
import * as api from '../../src/pr/observation.js';
import * as preparation from '../../src/delivery/merge-result.js';
import { cleanupGithubMerges, githubMergeArtifacts, publishGithubMerge } from '../../src/publication/github-merge-result.js';
import { configuration } from '../fixtures/fixture.js';
const pair = { pr: 17, head: 'a'.repeat(40), base: 'b'.repeat(40) };
const merge = 'c'.repeat(40), repository = 'maddevsio/i247';
const ref = preparation.mergeResultRef(pair);
let artifacts: { ref: string; object: { sha: string } }[];
let state: string;
let head: string;
beforeEach(() => {
  artifacts = []; state = 'open'; head = pair.head;
  vi.spyOn(api, 'github').mockImplementation(endpoint => {
    if (endpoint.includes('/matching-refs/')) return artifacts;
    if (endpoint.includes('/pulls/')) return { state, head: { sha: head }, base: { ref: 'main' } };
    if (endpoint.includes('/branches/')) return { commit: { sha: pair.base } };
    throw new Error(`Unexpected endpoint ${endpoint}`);
  });
  vi.spyOn(processBoundary, 'githubExec').mockImplementation((_command, args) => {
    artifacts = args.at(-1) === `:${ref}` ? [] : [{ ref, object: { sha: merge } }];
    return '';
  });
  vi.spyOn(preparation, 'prepareMergeResult').mockImplementation((_pair, _options, publish) => { publish(ref, merge); return merge; });
});
afterEach(() => vi.restoreAllMocks());
it('publishes only a dedicated immutable ref, observes uncertain outcomes and reuses exact objects', () => {
  const config = configuration();
  expect(githubMergeArtifacts(repository)).toEqual([]);
  artifacts = [{ ref: 'refs/i247/merge-result/pr-99/bbbbbbbbbbbb/aaaaaaaaaaaa', object: { sha: pair.base } }];
  expect(publishGithubMerge(config, pair)).toBe(merge);
  expect(processBoundary.githubExec).toHaveBeenCalledWith('git', expect.arrayContaining([`--force-with-lease=${ref}:`, `${merge}:${ref}`]), expect.any(Object));
  publishGithubMerge(config, pair);
  expect(processBoundary.githubExec).toHaveBeenCalledTimes(1);
  artifacts[0].object.sha = pair.head;
  expect(() => publishGithubMerge(config, pair)).toThrow('collision');
  artifacts = [];
  vi.mocked(processBoundary.githubExec).mockImplementation(() => { throw new Error('uncertain write'); });
  expect(() => publishGithubMerge(config, pair)).toThrow('uncertain write');
  vi.mocked(processBoundary.githubExec).mockReturnValue('');
  expect(() => publishGithubMerge(config, pair)).toThrow('readback uncertain');
});
it('retains active pairs, deletes obsolete/closed artifacts with exact leases and refuses unknown names', () => {
  artifacts = [{ ref, object: { sha: merge } }];
  cleanupGithubMerges(repository);
  expect(processBoundary.githubExec).not.toHaveBeenCalled();
  head = 'd'.repeat(40);
  cleanupGithubMerges(repository, pair);
  expect(processBoundary.githubExec).not.toHaveBeenCalled();
  cleanupGithubMerges(repository);
  expect(processBoundary.githubExec).toHaveBeenCalledWith('git', expect.arrayContaining([`--force-with-lease=${ref}:${merge}`, `:${ref}`]), expect.any(Object));
  artifacts = [{ ref, object: { sha: merge } }]; state = 'closed'; head = pair.head;
  cleanupGithubMerges(repository, pair);
  expect(artifacts).toEqual([]);
  artifacts = [{ ref: 'refs/i247/merge-result/unknown', object: { sha: merge } }];
  expect(() => cleanupGithubMerges(repository)).toThrow('Invalid factory');
});

it.each([
  { pushError: undefined, expected: 'deletion readback uncertain' },
  { pushError: 'git push unavailable', expected: 'git push unavailable' },
])('reports $expected when the deleted artifact still exists', ({ pushError, expected }) => {
  artifacts = [{ ref, object: { sha: merge } }];
  state = 'closed';
  vi.mocked(processBoundary.githubExec).mockImplementation(() => {
    if (pushError) throw new Error(pushError);
    return '';
  });
  expect(() => cleanupGithubMerges(repository)).toThrow(expected);
});

it('removes an old pair even with a different retained pair and tolerates unrelated refs in readback', () => {
  artifacts = [{ ref, object: { sha: merge } }]; head = 'd'.repeat(40);
  const other = { ref: 'refs/i247/merge-result/pr-99/bbbbbbbbbbbb/aaaaaaaaaaaa', object: { sha: pair.base } };
  vi.mocked(processBoundary.githubExec).mockImplementation(() => { artifacts = [other]; return ''; });
  cleanupGithubMerges(repository, { ...pair, head });
  expect(artifacts).toEqual([other]);
});

it.each(['open', 'unknown', 'closed'])('handles a retired base with PR state %s', pullState => {
  artifacts = [{ ref, object: { sha: merge } }];
  const read = vi.mocked(api.github).getMockImplementation()!;
  vi.mocked(api.github).mockImplementation(endpoint => {
    if (endpoint.includes('/pulls/')) return { state: pullState, head: { sha: head }, base: { ref: 'retired' } };
    if (endpoint.endsWith('/branches/retired')) throw new Error('HTTP 404');
    return read(endpoint);
  });
  const cleanup = () => cleanupGithubMerges(repository, undefined, pair.pr);
  if (pullState === 'closed') {
    cleanup();
    expect(processBoundary.githubExec).toHaveBeenCalledWith('git', expect.arrayContaining([`--force-with-lease=${ref}:${merge}`]), expect.any(Object));
  } else {
    if (pullState === 'open') cleanup();
    else expect(cleanup).toThrow('Invalid option');
    expect(processBoundary.githubExec).not.toHaveBeenCalled();
  }
});


it('preserves a stale artifact for an open PR during workflow delivery cleanup', () => {
  artifacts = [{ ref, object: { sha: merge } }];
  head = 'd'.repeat(40);
  cleanupGithubMerges(repository, undefined, pair.pr);
  expect(artifacts).toHaveLength(1);
  expect(api.github).not.toHaveBeenCalledWith(expect.stringContaining('/branches/'));
  expect(processBoundary.githubExec).not.toHaveBeenCalled();
});

it('rechecks dispatch authority before each merge-artifact mutation', () => {
  const refused = () => { throw new Error('dispatch authority expired'); };
  expect(() => publishGithubMerge(configuration(), pair, refused)).toThrow('dispatch authority expired');
  artifacts = [{ ref, object: { sha: merge } }];
  state = 'closed';
  expect(() => cleanupGithubMerges(repository, undefined, pair.pr, refused)).toThrow('dispatch authority expired');
  expect(processBoundary.githubExec).not.toHaveBeenCalled();
});

it('deletes a stale merge ref with a lease from a workflow outside the checkout', () => {
  const outside = temporaryDirectory('workflow-cwd-');
  try {
    const checkout = configuration().root;
    artifacts = [{ ref, object: { sha: merge } }];
    head = 'd'.repeat(40);
    const guard = vi.fn();
    vi.mocked(processBoundary.githubExec).mockImplementation((command, args, options) => {
      expect(command).toBe('git');
      expect(args).toContain(`--force-with-lease=${ref}:${merge}`);
      expect(args.at(-1)).toBe(`:${ref}`);
      expect(guard).toHaveBeenCalledOnce();
      execFileSync('git', ['rev-parse', '--git-dir'], { cwd: options?.cwd ?? outside.path, stdio: 'pipe' });
      artifacts = [];
      return '';
    });
    cleanupGithubMerges(repository, { ...pair, head }, undefined, guard, checkout);
    expect(artifacts).toEqual([]);
  } finally { outside.remove(); }
});
