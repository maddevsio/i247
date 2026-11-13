import { deleteDeliveredBranch } from '../../src/delivery/delivery-branch.js';
import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const repository = 'example/fake';
const head = { ref: 'feature/cleanup', sha: 'a'.repeat(40), repo: { full_name: repository } };
let exists: boolean, protectedBranch: boolean, sha: string, failure: string;
beforeEach(() => {
  exists = true; protectedBranch = false; sha = head.sha; failure = '';
  vi.mocked(execFileSync).mockReset().mockImplementation((_command, args) => {
    if (failure === 'network') throw new Error('network');
    if (args!.includes('DELETE')) {
      if (failure === 'delete') throw new Error('delete uncertain');
      if (failure !== 'readback') exists = false;
      return '';
    }
    if (!exists) throw Object.assign(new Error('absent'), { stderr: Buffer.from('gh: Not Found (HTTP 404)') });
    return JSON.stringify({ protected: protectedBranch, commit: { sha } });
  });
});
it('deletes and verifies the remote through the API without touching checked-out local branches', () => {
  expect(deleteDeliveredBranch(repository, head)).toContain('Deleted remote');
  expect(vi.mocked(execFileSync).mock.calls[1][1]).toEqual(['api', 'repos/example/fake/git/refs/heads/feature%2Fcleanup', '--method', 'DELETE', '--include']);
  expect(deleteDeliveredBranch(repository, head)).toContain('already gone');
});
it('retains protected and foreign branches with an explicit note', () => {
  protectedBranch = true;
  expect(deleteDeliveredBranch(repository, head)).toContain('protected');
  protectedBranch = false;
  expect(deleteDeliveredBranch('another/repo', head)).toContain('fork');
  expect(vi.mocked(execFileSync).mock.calls.every(c => !c[1]!.includes('DELETE'))).toBe(true);
});
it('refuses changed heads and exposes transport and readback failures for explicit retry', () => {
  sha = 'b'.repeat(40);
  expect(() => deleteDeliveredBranch(repository, head)).toThrow('changed');
  sha = head.sha;
  for (const value of ['network', 'delete', 'readback']) {
    failure = value;
    expect(() => deleteDeliveredBranch(repository, head)).toThrow(value === 'readback' ? 'readback failed' : value === 'delete' ? 'uncertain' : 'network');
  }
  failure = '';
  expect(deleteDeliveredBranch(repository, head)).toContain('Deleted');
});
