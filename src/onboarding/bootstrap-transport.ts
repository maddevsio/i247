import { spawnSync } from 'node:child_process';

export function bootstrapFileHeaders(endpoint: string, cwd: string) {
  return spawnSync('gh', ['api', '--include', '--method', 'HEAD', endpoint],
    { cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] });
}
