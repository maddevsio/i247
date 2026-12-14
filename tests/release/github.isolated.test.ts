import { expect, test, vi } from 'vitest';
import { githubNativeExec } from '../../src/github/native.ts';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../../src/github/transport-limits.ts';
import { api, pages } from '../../src/release/github.ts';

vi.mock('../../src/github/native.ts');
const command = vi.mocked(githubNativeExec);
const options = { encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit };

test('reads all GitHub response pages through the repository endpoint', () => {
  command.mockReturnValue('{"id":1}\n{"id":2}\n');
  expect(pages('releases?per_page=100')).toEqual([{ id: 1 }, { id: 2 }]);
  expect(command).toHaveBeenCalledWith('gh', [
    'api', '--hostname', 'github.com', 'repos/maddevsio/i247/releases?per_page=100', '--paginate', '--jq', '.[] | @json',
  ], options);
});

test('returns an empty result when the paginated response has no entries', () => {
  command.mockReturnValue('');
  expect(pages('releases?per_page=100')).toEqual([]);
});

test('decodes a single API response and forwards request fields', () => {
  command.mockReturnValue('{"id":42}');
  const path = 'repos/maddevsio/i247/releases';
  expect(api('releases', '-F', 'draft=true')).toEqual({ id: 42 });
  expect(command).toHaveBeenCalledWith('gh', ['api', '--hostname', 'github.com', path, '-F', 'draft=true'], options);
});
