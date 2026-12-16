import { githubNativeExec } from '../../src/github/native.ts';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../../src/github/transport-limits.ts';
import { repository } from '../../src/release/version.ts';

export function github(...args: string[]) {
  return githubNativeExec('gh', args, {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit,
  }).trim();
}

export function api<T>(path: string, ...args: string[]): T {
  return JSON.parse(github('api', '--hostname', 'github.com', `repos/${repository}/${path}`, ...args)) as T;
}

export function pages<T>(path: string): T[] {
  const rows = github('api', '--hostname', 'github.com', `repos/${repository}/${path}`, '--paginate', '--jq', '.[] | @json');
  return rows.split('\n').filter(row => row.trim() !== '').map(row => JSON.parse(row) as T);
}
