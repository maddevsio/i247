import { githubNativeSpawn as spawnSync } from './github-native.ts';
import { countGithubCall } from './github-accounting.ts';

export function candidateTitle(sha: string, ref: string, pr = '') {
  if (!/^[a-f0-9]{40}$/.test(sha) || !ref || /[\r\n]/.test(ref) || pr !== '' && !/^[1-9][0-9]*$/.test(pr)) throw new Error('Invalid candidate title identity');
  return { candidate_short_sha: sha.slice(0, 7), candidate_ref: ref, candidate_pr: pr };
}

/** Validate generated dispatch identity against checkout and GitHub, before installation. */
export function verifyCandidate(env: NodeJS.ProcessEnv, gitSha: string, readPr = (repository: string, pr: string) => {
  countGithubCall('gh', ['api', `repos/${repository}/pulls/${pr}`]);
  const response = spawnSync('gh', ['api', '--hostname', 'github.com', `repos/${repository}/pulls/${pr}`], { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576 });
  if (response.status !== 0 || response.error) throw new Error('PR identity observation unavailable');
  return JSON.parse(response.stdout);
}): void {
  if (!/^[a-f0-9]{40}$/.test(gitSha) || gitSha !== env.GITHUB_SHA) throw new Error('Checkout and run SHA mismatch');
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return;
  if (env.EXPECTED_SHA !== gitSha) throw new Error('Expected SHA mismatch');
  const generated = candidateTitle(gitSha, env.GITHUB_REF_NAME!, env.CANDIDATE_PR);
  if (env.CANDIDATE_SHORT_SHA !== generated.candidate_short_sha || env.CANDIDATE_REF !== generated.candidate_ref) throw new Error('Generated title SHA/ref mismatch');
  if (generated.candidate_pr) {
    const pull = readPr(env.GITHUB_REPOSITORY!, generated.candidate_pr);
    if (String(pull.number) !== generated.candidate_pr || pull.state !== 'open' || pull.head.sha !== gitSha || pull.head.ref !== generated.candidate_ref || pull.head.repo.full_name !== env.GITHUB_REPOSITORY) throw new Error('Generated title PR mismatch');
  }
}
