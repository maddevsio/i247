import { makeBaseMerge } from '../fixtures/clean-base-git.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { proveCleanBaseMerge } from '../../src/ci/clean-base-ci.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', async original => {
  const module = await original<typeof child>();
  return { ...module, execFileSync: vi.fn(module.execFileSync) };
});

it.each(['clean', 'overlap', 'changed tree'] as const)('verifies the exact Git evidence for a %s base merge', mode => {
  const folder = temporaryDirectory('ci-base-proof-');
  try {
    const { original, source, base, head, mergeCommit } = makeBaseMerge(folder.path, mode);
    const prove = (prior: string, target: string, current: string) => proveCleanBaseMerge(folder.path, prior, target, current, 30000);
    expect(prove(source, head, base)).toBe(mode === 'clean' ? original : null);
    expect(prove(source, 'f'.repeat(40), base)).toBeNull();
    expect(prove(source, base, head)).toBeNull();
    expect(prove(source, mergeCommit(source, original), original)).toBeNull();
    expect(prove(original, mergeCommit(original, base), base)).toBeNull();
    if (mode === 'clean') {
      const check = vi.mocked(child.execFileSync);
      const run = check.getMockImplementation()!;
      check.mockImplementation((file, args, options) => {
        if (args?.includes('merge-tree')) return 'f'.repeat(40);
        return run(file, args, options);
      });
      try { expect(prove(source, head, base)).toBeNull(); }
      finally { check.mockImplementation(run); }
    }
  } finally { folder.remove(); }
});
