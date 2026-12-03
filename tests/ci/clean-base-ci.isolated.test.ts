import { expect, it } from 'vitest';
import { proveCleanBaseMerge } from '../../src/ci/clean-base-ci.js';
import { makeBaseMerge } from './fixtures/clean-base-git.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it.each(['clean', 'overlap', 'changed tree'] as const)('inspects the actual Git objects for a %s base merge', mode => {
  const folder = temporaryDirectory('ci-base-proof-');
  try {
    const { original, source, base, head, mergeCommit } = makeBaseMerge(folder.path, mode);
    const prove = (target: string, current: string) => proveCleanBaseMerge(folder.path, target, current);
    expect(prove(head, base)).toEqual(mode === 'clean' ? { sourceHead: source, sourceBase: original, base } : null);
    expect(prove('f'.repeat(40), base)).toBeNull();
    expect(prove(head, original)).toBeNull();
    expect(prove(mergeCommit(source, original), original)).toBeNull();
    expect(prove(mergeCommit(original, base), base)).toBeNull();
  } finally { folder.remove(); }
});
