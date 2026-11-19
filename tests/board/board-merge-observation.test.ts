import { expect, it, vi } from 'vitest';
import { boardMergeObservations } from '../../src/board/board-merge-observation.js';
import { configuration, nativeCiEvidence, candidateSha as head } from '../fixtures/fixture.js';
import * as ci from '../../src/ci/ci.js';

it('uses current merge-result observations for each candidate, keyed by head and pull request', () => {
  const settings = configuration().githubReadiness!;
  const snapshot = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(nativeCiEvidence());
  try {
    const result = new Map(boardMergeObservations(settings, [{ number: 17, head: { sha: head } }, { number: 18, head: { sha: head } }], 'example'));
    expect([...result.keys()]).toEqual([`${head}:17`, `${head}:18`]);
    expect(result.get(`${head}:17`)).toMatchObject({ ...nativeCiEvidence(), project: 'example' });
    expect(snapshot).toHaveBeenCalledWith(settings, { sha: head, pr: '17' }, expect.any(Map));
    expect(snapshot).toHaveBeenCalledWith(settings, { sha: head, pr: '18' }, expect.any(Map));
    expect(snapshot.mock.calls[0][2]).toBe(snapshot.mock.calls[1][2]);
    boardMergeObservations(settings, [{ number: 17, head: { sha: head } }], 'example');
    expect(snapshot.mock.calls[2][2]).not.toBe(snapshot.mock.calls[0][2]);
  } finally { vi.restoreAllMocks(); }
});
