import { abbreviateCommitSha } from '../model/git-identity.ts';
/** Dependency-free result shared by pre-install CI, Make and Actions. */
export type CheckStage = {
  name: string; status: 'passed' | 'failed' | 'skipped' | 'unknown';
  duration_ms: number | null; diagnostic: string | null; metrics: Record<string, string | number>;
};
export type CheckResult = {
  version: 1; sha: string; run: string; attempt: string; ref: string; pr: string;
  expected_stages: string[]; stages: CheckStage[]; links: string[];
};

export type CheckBrief = {
  status: 'success' | 'failure' | 'pending' | 'unknown'; sha: string; run: string; attempt: string; identity: string;
  failed_stage: string | null; diagnostic: string; next: string; links: string[]; stages: CheckStage[];
};

export function checkBrief(result: CheckResult): CheckBrief {
  const failed = result.stages.find(stage => stage.status === 'failed');
  const complete = (stage: CheckStage) => stage.status === 'passed' || stage.status === 'skipped'
    && stage.diagnostic?.startsWith('skipped: ') && result.stages.some(item => item.name === 'plan' && item.status === 'passed');
  const succeeded = !failed && result.expected_stages.length > 0 && result.stages.every(complete)
    && result.expected_stages.every(name => result.stages.some(stage => stage.name === name && complete(stage)));
  const successOrUnknown = succeeded ? 'success' : 'unknown';
  const status = failed ? 'failure' : successOrUnknown;
  const nextWithoutFailure = succeeded ? 'Reuse this verified result; no new CI request needed.' : 'Reconcile missing or unexecuted stages; no passing result is established.';
  return { status, sha: result.sha, run: result.run, attempt: result.attempt,
    identity: `${result.pr ? `PR #${result.pr}` : result.ref} · ${abbreviateCommitSha(result.sha)}`,
    failed_stage: failed?.name ?? null, diagnostic: failed ? failed.diagnostic ?? 'Diagnostic unavailable' : 'No failure observed',
    next: failed ? `Fix ${failed.name}, run make check locally, then explicitly retry the current candidate if authorized.`
      : nextWithoutFailure,
    links: result.links, stages: result.stages };
}

export { checkMarkdown } from './check-markdown.ts';
export { parseCheckResult } from './check-result-parse.ts';
