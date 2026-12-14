import { expect, test, vi } from 'vitest';
import { run } from '../../scripts/build/launcher-state.mjs';
import { api, pages } from '../../src/release/github.ts';

vi.mock('../../scripts/build/launcher-state.mjs');

test('reads all GitHub response pages through the repository endpoint', () => {
  vi.mocked(run).mockReturnValue('{"id":1}\n{"id":2}\n');
  expect(pages('releases?per_page=100')).toEqual([{ id: 1 }, { id: 2 }]);
  expect(run).toHaveBeenCalledWith(process.cwd(), 'gh', [
    'api', 'repos/maddevsio/i247/releases?per_page=100', '--paginate', '--jq', '.[] | @json',
  ], { stdio: ['ignore', 'pipe', 'inherit'] });
});

test('returns an empty result when the paginated response has no entries', () => {
  vi.mocked(run).mockReturnValue('');
  expect(pages('releases?per_page=100')).toEqual([]);
});

test('decodes a single API response and forwards request fields', () => {
  vi.mocked(run).mockReturnValue('{"id":42}');
  const path = 'repos/maddevsio/i247/releases';
  expect(api('releases', '-F', 'draft=true')).toEqual({ id: 42 });
  expect(run).toHaveBeenCalledWith(process.cwd(), 'gh', ['api', path, '-F', 'draft=true'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
});
