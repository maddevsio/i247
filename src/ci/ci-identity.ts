import { abbreviateCommitSha } from '../model/git-identity.ts';
import { verifyMergeCheckout } from './ci-merge-identity.ts';
import { githubNativeSpawn as spawnSync } from '../github/github-native.ts';

export function candidateTitle(sha: string, ref: string, pr = '') {
  if (!/^[a-f0-9]{40}$/.test(sha) || !ref || /[\r\n]/.test(ref) || pr !== '' && !/^[1-9][0-9]*$/.test(pr)) throw new Error('Invalid candidate title identity');
  return { candidate_short_sha: abbreviateCommitSha(sha), candidate_ref: ref, candidate_pr: pr };
}

/** The ordered batch members travel as one dispatch input and appear in the run name. */
export function batchPrs(members: number[]) {
  if (!members.length || members.some(pr => !Number.isInteger(pr) || pr < 1) || new Set(members).size !== members.length) throw new Error('Invalid batch PR list');
  return { candidate_batch: members.map(pr => `#${pr}`).join(' ') };
}

type CandidatePull = { number: number; state: string; head: { sha: string; ref: string; repo: { full_name: string } }; base?: { ref: string } };

function readCandidatePull(repository: string, pr: string): CandidatePull {
  const response = spawnSync('gh', ['api', '--hostname', 'github.com', `repos/${repository}/pulls/${pr}`], { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576 });
  if (response.status !== 0 || response.error) throw new Error('PR identity observation unavailable');
  return JSON.parse(response.stdout) as CandidatePull;
}

/** Validate generated dispatch identity against checkout and GitHub, before installation. */
export function verifyCandidate(env: NodeJS.ProcessEnv, gitSha: string, readPr = readCandidatePull): void {
  if (env.EXPECTED_MERGE) return verifyMergeCandidate(env, gitSha, readPr);
  if (!/^[a-f0-9]{40}$/.test(gitSha) || gitSha !== env.GITHUB_SHA) throw new Error('Checkout and run SHA mismatch');
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return;
  if (env.EXPECTED_SHA !== gitSha) throw new Error('Expected SHA mismatch');
  const generated = candidateTitle(gitSha, env.GITHUB_REF_NAME!, env.CANDIDATE_PR);
  if (env.CANDIDATE_SHORT_SHA !== generated.candidate_short_sha || env.CANDIDATE_REF !== generated.candidate_ref) throw new Error('Generated title SHA/ref mismatch');
  if (env.CANDIDATE_BATCH) return verifyBatchCandidate(env, readPr);
  verifyGeneratedPull(env, gitSha, generated, readPr);
}

function verifyGeneratedPull(env: NodeJS.ProcessEnv, gitSha: string, generated: ReturnType<typeof candidateTitle>, readPr: typeof readCandidatePull) {
  if (!generated.candidate_pr) return;
  const pull = readPr(env.GITHUB_REPOSITORY!, generated.candidate_pr);
  if (String(pull.number) !== generated.candidate_pr || pull.state !== 'open' || pull.head.sha !== gitSha || pull.head.ref !== generated.candidate_ref || pull.head.repo.full_name !== env.GITHUB_REPOSITORY) throw new Error('Generated title PR mismatch');
}

function verifyBatchCandidate(env: NodeJS.ProcessEnv, readPr: typeof readCandidatePull) {
  const refs = String(env.CANDIDATE_BATCH).split(' ');
  if (!refs.length || refs.some(ref => !/^#[1-9][0-9]*$/.test(ref)) || new Set(refs).size !== refs.length) throw new Error('Batch PR list mismatch');
  for (const ref of refs) {
    const pr = ref.slice(1);
    const pull = readPr(env.GITHUB_REPOSITORY!, pr);
    if (String(pull.number) !== pr || pull.state !== 'open' || pull.head.repo.full_name !== env.GITHUB_REPOSITORY) throw new Error('Batch PR mismatch');
    const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', pull.head.sha, 'HEAD'], { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576 });
    if (ancestor.status !== 0 || ancestor.error) throw new Error(`Batch member not in merge: PR #${pr}`);
  }
}

function verifyMergeCandidate(env: NodeJS.ProcessEnv, gitSha: string, readPr: typeof readCandidatePull) {
  const { EXPECTED_MERGE: merge, EXPECTED_SHA: head, EXPECTED_BASE: base, CANDIDATE_PR: pr } = env;
  if (![merge, head, base].every(value => /^[a-f0-9]{40}$/.test(value ?? '')) || gitSha !== merge || ![head, base].includes(env.GITHUB_SHA) || env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw new Error('Merge candidate SHA mismatch');
  const generated = mergeCandidateTitle(env);
  const pull = readPr(env.GITHUB_REPOSITORY!, generated.candidate_pr);
  if (pull.head.sha !== head) throw new Error(`Merge candidate PR mismatch: expected head ${head}; observed ${pull.head.sha}`);
  if (String(pull.number) !== pr || pull.state !== 'open' || pull.head.ref !== generated.candidate_ref || pull.head.repo.full_name !== env.GITHUB_REPOSITORY) throw new Error('Merge candidate PR mismatch');
  if (!pull.base?.ref) throw new Error('Merge candidate PR mismatch: missing base ref');
  verifyMergeCheckout(env, pull.base.ref);
}

function mergeCandidateTitle(env: NodeJS.ProcessEnv) {
  const { EXPECTED_MERGE: merge, EXPECTED_SHA: head, EXPECTED_BASE: base, CANDIDATE_PR: pr } = env;
  const generated = candidateTitle(head!, env.CANDIDATE_REF!, pr);
  if ((env.MERGE_SHORT_SHA || env.BASE_SHORT_SHA) && (env.MERGE_SHORT_SHA !== abbreviateCommitSha(merge!) || env.BASE_SHORT_SHA !== abbreviateCommitSha(base!))) throw new Error('Merge candidate title mismatch');
  if (!pr || env.CANDIDATE_SHORT_SHA !== generated.candidate_short_sha) throw new Error('Merge candidate title mismatch');
  return generated;
}

/** Lane labels do not participate in the exact commit identity. */
export function ciIdentityTitle(title: string) {
  return title.replace(/ · (delivery|ordinary)$/, '');
}
