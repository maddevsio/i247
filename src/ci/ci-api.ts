import { githubSpawn as spawnSync } from '../github/github-process.js';

export class CiApiError extends Error {}

export function ciApi(path: string): unknown {
  const result = spawnSync('gh', ['api', '--hostname', 'github.com', path], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1048576, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new CiApiError('github_unavailable');
  return JSON.parse(result.stdout);
}

