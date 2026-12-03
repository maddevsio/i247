import { withGithubCommand } from './github-accounting.ts';
import { githubNativeSpawn } from './github-native.ts';

await withGithubCommand(() => {
  const result = githubNativeSpawn('gh', ['auth', 'status'], { encoding: 'utf8', timeout: 30000 });
  process.exitCode = result.status ?? 1;
});
