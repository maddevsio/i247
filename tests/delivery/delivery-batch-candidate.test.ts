import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { composeBatch } from '../../src/delivery/delivery-batch-candidate.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
const base = 'b'.repeat(40), tree = 'd'.repeat(40);
const members = [1, 2, 3].map(pr => ({ issue: pr + 100, pr, head: String(pr).repeat(40) }));
function processFake(conflict = '') {
  let index = 0;
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    if (args?.[0] === 'merge-tree') {
      if (args[4] === conflict) throw Object.assign(new Error('conflict'), { status: 1 });
      return tree;
    }
    if (args?.[0] === 'commit-tree') return (++index + 4).toString().repeat(40);
    return '';
  });
}

it('composes real git decisions with ordered parents and retains evidence before one publication', () => {
  const temp = temporaryDirectory('batch-candidate-');
  try {
    processFake();
    const publish = vi.fn((ref, candidate) => {
      expect(ref).toMatch(/^refs\/heads\/i247-batch\/[a-f0-9]{64}$/);
      expect(JSON.parse(readFileSync(temp.path + '/' + readdirSync(temp.path)[0], 'utf8'))).toEqual(candidate);
    });
    const candidate = composeBatch(base, members, { root: temp.path, remote: 'forge', directory: temp.path, timeout: 30 }, vi.fn(), publish);
    expect(candidate).toMatchObject({ base, merge: '7'.repeat(40), members: [
      { pr: 1, base, merge: '5'.repeat(40), tree }, { pr: 2, base: '5'.repeat(40), merge: '6'.repeat(40) },
      { pr: 3, base: '6'.repeat(40), merge: '7'.repeat(40) },
    ] });
    expect(publish).toHaveBeenCalledTimes(1);
    const fetches = vi.mocked(execFileSync).mock.calls.filter(call => call[1]?.[0] === 'fetch').map(call => call[1]);
    expect(fetches).toEqual([
      ['fetch', '--no-tags', '--no-write-fetch-head', 'forge', base, members[0].head],
      ['fetch', '--no-tags', '--no-write-fetch-head', 'forge', members[1].head],
      ['fetch', '--no-tags', '--no-write-fetch-head', 'forge', members[2].head],
    ]);
  } finally { temp.remove(); }
});

it('returns conflicts to their implementers and continues with the preceding clean prefix', () => {
  const temp = temporaryDirectory('batch-conflict-');
  try {
    processFake(members[1].head);
    const reject = vi.fn();
    const candidate = composeBatch(base, members, { root: temp.path, remote: 'forge', directory: temp.path, timeout: 30 }, reject, vi.fn());
    expect(candidate.members.map(member => member.pr)).toEqual([1, 3]);
    expect(reject).toHaveBeenCalledWith(members[1], expect.stringContaining('Merge conflict'));
  } finally { temp.remove(); }
});

it('does not publish empty candidates and propagates transport failures', () => {
  const temp = temporaryDirectory('batch-empty-');
  try {
    processFake(members[0].head);
    const options = { root: temp.path, remote: 'forge', directory: temp.path, timeout: 30 };
    const publish = vi.fn();
    expect(composeBatch(base, members.slice(0, 1), options, vi.fn(), publish).members).toEqual([]);
    expect(composeBatch(base, [], options, vi.fn(), publish)).toEqual({ base, merge: base, members: [] });
    expect(publish).not.toHaveBeenCalled();
    vi.mocked(execFileSync).mockImplementation(() => { throw new Error('fetch unavailable'); });
    expect(() => composeBatch(base, members, options, vi.fn(), publish)).toThrow('fetch unavailable');
    expect(() => composeBatch('invalid', members, options, vi.fn(), publish)).toThrow();
  } finally { temp.remove(); }
});
