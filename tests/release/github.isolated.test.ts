import { execFileSync } from 'node:child_process';
import { expect, test, vi } from 'vitest';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../../src/github/transport-limits.ts';
import { api, pages } from '../../tools/release/github.ts';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const command = vi.mocked(execFileSync);
const options = { encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit };
const headers = 'HTTP/2.0 200 OK\nContent-Type: application/json\r\n\r\n';

test('reads both file pages across blank rows in the included response', () => {
  command.mockReturnValue(`${headers}{"filename":"a"}\n\n${headers} \t\r\n{"filename":"b"}\n`);
  expect(pages('pulls/1085/files?per_page=100')).toEqual([{ filename: 'a' }, { filename: 'b' }]);
  expect(command).toHaveBeenCalledWith('gh', [
    'api', '--hostname', 'github.com', 'repos/maddevsio/i247/pulls/1085/files?per_page=100', '--paginate', '--jq', '.[] | @json', '--include',
  ], options);
});

test('rejects a malformed JSON row in a later page', () => {
  command.mockReturnValue(`${headers}{"id":1}\n\n${headers}{"id":\n`);
  expect(() => pages('releases?per_page=100')).toThrow(SyntaxError);
});

test('returns an empty result when the paginated response has no entries', () => {
  command.mockReturnValue('');
  expect(pages('releases?per_page=100')).toEqual([]);
});

test('decodes a single API response and forwards request fields', () => {
  command.mockReturnValue('{"id":42}');
  const path = 'repos/maddevsio/i247/releases';
  expect(api('releases', '-F', 'draft=true')).toEqual({ id: 42 });
  expect(command).toHaveBeenCalledWith('gh', ['api', '--hostname', 'github.com', path, '-F', 'draft=true', '--include'], options);
});
