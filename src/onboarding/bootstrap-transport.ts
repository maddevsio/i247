import { githubNativeSpawn } from '../github/github-native.js';

export function bootstrapFileMetadata(endpoint: string, cwd: string) {
  return githubNativeSpawn('gh', ['api', '--include', '--jq', '.path', endpoint],
    { cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] });
}
