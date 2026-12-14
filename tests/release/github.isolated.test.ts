import { expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { pages } from '../../src/release/github.ts';

vi.mock('../../scripts/build/launcher-state.mjs');

test('reads all GitHub response pages through the repository endpoint', () => {
  vi.mocked(run).mockReturnValue(' [[1],[2]]\n');
  expect(pages('releases?per_page=100')).toEqual([1, 2]);
  expect(run).toHaveBeenCalledWith(process.cwd(), 'gh', [
    'api', 'repos/maddevsio/i247/releases?per_page=100', '--paginate', '--slurp',
  ], { stdio: ['ignore', 'pipe', 'inherit'] });
});
