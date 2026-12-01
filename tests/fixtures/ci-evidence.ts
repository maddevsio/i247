
/** Shared exact-revision identities for native CI and PR observation tests. */
export const candidateSha = 'a'.repeat(40);
export const previousSha = 'b'.repeat(40);

/** Native Actions wire evidence shared by observer and delivery-gate tests. */
export function nativeCiEvidence() {
  const at = '2026-11-10T18:59:36Z';
  return { source: 'github-actions/gh-api', observed_at: at, repository: 'maddevsio/i247', workflow: 'check.yml', required_jobs: ['check'],
    strategy: 'head-contains-base' as const, base_sha: null, project: 'example', candidate_sha: candidateSha, identity: 'head' as const, pr: '', requested_run: '', tested_sha: candidateSha,
    run: { id: 42, head_sha: candidateSha, head_branch: 'feature', path: '.github/workflows/check.yml', event: 'push', run_attempt: 1,
      status: 'completed', conclusion: 'success', created_at: at, updated_at: at, html_url: 'https://github.com/run/42' },
    jobs: [{ id: 100, run_id: 42, run_attempt: 1, head_sha: candidateSha, name: 'check', status: 'completed', conclusion: 'success',
      started_at: at, completed_at: at, html_url: 'https://github.com/job/100', runner_name: 'example-runner', labels: ['linux', 'example-ci'] }],
    status: 'success' as const, reason: 'all_jobs_succeeded' };
}

/** A known candidate still waiting for its runner. */
export function queuedCiEvidence() {
  const evidence = nativeCiEvidence();
  return { ...evidence, status: 'pending' as const, run: { ...evidence.run, status: 'queued', conclusion: null },
    jobs: evidence.jobs.map(job => ({ ...job, status: 'queued', conclusion: null, started_at: null })) };
}

/** Native steps proving the selected merge checks passed. */
export function mergeCheckSteps() {
  return ['Plan required checks', 'Check repository structure', 'Generated check summary']
    .map(name => ({ name, status: 'completed', conclusion: 'success' }));
}

export function nativeCiResponse(endpoint: string, evidence: ReturnType<typeof nativeCiEvidence>) {
  if (endpoint.includes('/workflows/')) return { total_count: 1, workflow_runs: [evidence.run] };
  if (endpoint.includes('/jobs?')) return { total_count: 1, jobs: evidence.jobs };
  return evidence.run;
}
