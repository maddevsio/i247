import { abbreviateCommitSha, mergeParentCount } from '../../src/model/git-identity.ts';
import { candidateTitle } from '../../src/ci/ci-identity.ts';
import { run } from '../../scripts/build/launcher-state.mjs';
import { api, github, pages } from './github.ts';
import { repository } from '../../src/release/version.ts';
import { isReleaseBranch } from './version.ts';

const target = 'main';
const workflow = 'check.yml';
const fullSha = /^[a-f0-9]{40}$/u;

type Side = { ref: string; sha: string; repo: { full_name: string } | null };
type Pull = { number: number; state: string; mergeable: boolean | null; merge_commit_sha: string | null; head: Side; base: Side };
type Commit = { sha: string; parents: { sha: string }[] };

function observeReleasePull(pr: string) {
  const pull = api<Pull>(`pulls/${pr}`);
  if (String(pull.number) !== pr || pull.state !== 'open' || pull.base.ref !== target
    || pull.base.repo?.full_name !== repository || pull.head.repo?.full_name !== repository
    || !isReleaseBranch(pull.head.ref) || !pages<{ filename: string; status: string }>(`pulls/${pr}/files?per_page=100`)
      .some(file => file.filename === 'RELEASE.md' && file.status !== 'removed')) {
    throw new Error(`PR #${pr} is not an open internal i247 release into ${target}`);
  }
  return pull;
}

export function releaseCiPlan(pr: string) {
  if (!/^[1-9][0-9]*$/u.test(pr)) throw new Error('RELEASE_PR must be a positive PR number');
  const pull = observeReleasePull(pr);
  const { head: { sha: head, ref }, merge_commit_sha: merge } = pull;
  const base = api<{ commit: { sha: string } }>(`branches/${target}`).commit.sha;
  if (pull.mergeable !== true || !merge || ![head, base, merge].every(sha => fullSha.test(sha)) || pull.base.sha !== base) {
    throw new Error(`PR #${pr} has no current exact merge result`);
  }
  const mergeRef = `refs/pull/${pr}/merge`;
  const liveMerge = run(process.cwd(), 'git', ['ls-remote', `https://github.com/${repository}.git`, mergeRef],
    { timeout: 30000 }).trim();
  const commit = api<Commit>(`commits/${merge}`);
  if (liveMerge !== `${merge}\t${mergeRef}` || commit.sha !== merge || commit.parents.length !== mergeParentCount
    || commit.parents[0].sha !== base || commit.parents[1].sha !== head) {
    throw new Error(`PR #${pr} merge result does not match the live head and base`);
  }
  const fields = { expected_sha: head, ...candidateTitle(head, ref, pr), expected_merge: merge, expected_base: base,
    merge_short_sha: abbreviateCommitSha(merge), base_short_sha: abbreviateCommitSha(base) };
  const dispatch = ['workflow', 'run', workflow, '--repo', `github.com/${repository}`, '--ref', target,
    ...Object.entries(fields).flatMap(([key, value]) => ['--field', `${key}=${value}`])];
  return { repository, pr: pull.number, target, base, head, merge, dispatch };
}

export function dispatchReleaseCi(plan: ReturnType<typeof releaseCiPlan>, expected: (string | undefined)[]) {
  if ([plan.head, plan.base, plan.merge].some((sha, index) => sha !== expected[index])) {
    throw new Error('Release CI head, base or merge changed or was omitted. Run the preview again.');
  }
  try { github(...plan.dispatch); }
  catch (error) {
    throw new Error('Release CI dispatch outcome uncertain. Inspect native workflow runs before retrying.', { cause: error });
  }
}
