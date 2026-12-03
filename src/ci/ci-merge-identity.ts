import { githubNativeSpawn as spawnSync } from '../github/github-native.ts';

/** Validate the dispatched Git object; delivery candidates also require the current target. */
export function verifyMergeCheckout(env: NodeJS.ProcessEnv, baseRef: string) {
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576 });
    if (result.status !== 0 || result.error) throw new Error('Merge checkout observation unavailable');
    return result.stdout.trim();
  };
  if (env.RUNNER_LANE === 'candidate') {
    const branch = JSON.parse(run('gh', ['api', `repos/${env.GITHUB_REPOSITORY}/branches/${encodeURIComponent(baseRef)}`])) as { commit: { sha: string } };
    if (branch.commit.sha !== env.EXPECTED_BASE) throw new Error('Merge checkout current base mismatch');
  }
  const [parents, tree] = run('git', ['show', '-s', '--format=%P%n%T', 'HEAD']).split('\n');
  if (parents !== `${env.EXPECTED_BASE} ${env.EXPECTED_SHA}`) throw new Error('Merge checkout parents mismatch');
  if (run('git', ['merge-tree', '--write-tree', '--no-messages', env.EXPECTED_BASE!, env.EXPECTED_SHA!]) !== tree) throw new Error('Merge checkout tree mismatch');
}
