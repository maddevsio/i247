import { githubNativeSpawn as spawnSync } from '../github/github-native.ts';

/** Validate the actual Git object and current target, independently of PR snapshot metadata. */
export function verifyMergeCheckout(env: NodeJS.ProcessEnv, baseRef: string) {
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576 });
    if (result.status !== 0 || result.error) throw new Error('Merge checkout observation unavailable');
    return result.stdout.trim();
  };
  const branch = JSON.parse(run('gh', ['api', `repos/${env.GITHUB_REPOSITORY}/branches/${encodeURIComponent(baseRef)}`]));
  const [parents, tree] = run('git', ['show', '-s', '--format=%P%n%T', 'HEAD']).split('\n');
  if (branch.commit.sha !== env.EXPECTED_BASE || parents !== `${env.EXPECTED_BASE} ${env.EXPECTED_SHA}`) throw new Error('Merge checkout parents/current base mismatch');
  if (run('git', ['merge-tree', '--write-tree', '--no-messages', env.EXPECTED_BASE!, env.EXPECTED_SHA!]) !== tree) throw new Error('Merge checkout tree mismatch');
}
