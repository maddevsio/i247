import { bytesPerMebibyte } from '../model/byte-units.js';
import { githubReadTimeoutMs } from '../github/transport-limits.js';
import { githubSpawn as spawnSync } from '../github/github-process.js';

export class CiApiError extends Error {}

const ciResponseMebibytes = 2;
const ciResponseByteLimit = ciResponseMebibytes * bytesPerMebibyte;

export function ciApi(path: string): unknown {
  const result = spawnSync('gh', ['api', '--hostname', 'github.com', path], {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: ciResponseByteLimit, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new CiApiError('github_unavailable');
  return JSON.parse(result.stdout);
}

