import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const id = z.number().int().positive();
const timestamp = z.iso.datetime();
const state = { status: z.string(), conclusion: z.string().nullable() };
const runSchema = z.object({
  id, head_sha: sha, path: z.string(), event: z.string(), run_attempt: id,
  ...state, created_at: timestamp, updated_at: timestamp, html_url: z.url(),
});
const jobSchema = z.object({
  id, run_id: id, run_attempt: id, head_sha: sha, name: z.string(), ...state,
  started_at: timestamp.nullable(), completed_at: timestamp.nullable(),
  html_url: z.url(), runner_name: z.string().nullable(), labels: z.array(z.string()),
});
const requestSchema = z.object({
  sha, run: z.string().regex(/^[1-9][0-9]*$/).or(z.literal('')).default(''),
  mode: z.enum(['head', 'pr-merge']).default('head'),
  pr: z.string().regex(/^[1-9][0-9]*$/).or(z.literal('')).default(''),
}).refine(input => input.mode === 'head' ? input.pr === '' : input.pr !== '' && input.run !== '', 'pr-merge requires PR and run; head does not accept PR');
type Status = 'no-run' | 'pending' | 'success' | 'failure' | 'cancelled' | 'stale' | 'unavailable';

function api(path: string): unknown {
  const result = spawnSync('gh', ['api', '--hostname', 'github.com', path], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('github_unavailable');
  return JSON.parse(result.stdout);
}

/** One explicit authenticated observation; no watcher, cache, polling or production writes. */
export function ciSnapshot(config: FactoryConfig, request: { sha?: string; run?: string; mode?: string; pr?: string }) {
  const input = requestSchema.parse(request);
  const source = config.ciSource;
  const evidence = {
    source: 'github-actions/gh-api', observed_at: new Date().toISOString(),
    repository: source?.repository ?? null, workflow: source?.workflow ?? null, required_jobs: source?.requiredJobs ?? [],
    candidate_sha: input.sha, identity: input.mode, pr: input.pr, requested_run: input.run,
    tested_sha: null as string | null, run: null as z.infer<typeof runSchema> | null,
    jobs: [] as z.infer<typeof jobSchema>[],
  };
  const finish = (status: Status, reason: string) => ({ ...evidence, status, reason });
  if (!source) return finish('unavailable', 'unconfigured');
  const root = `repos/${source.repository}`;
  try {
    let testedSha = input.sha;
    if (input.mode === 'pr-merge') {
      const pr = z.object({ head: z.object({ sha }), merge_commit_sha: sha.nullable(), state: z.string() }).parse(api(`${root}/pulls/${input.pr}`));
      if (pr.head.sha !== input.sha || pr.state !== 'open' || pr.merge_commit_sha === null) return finish('stale', 'pr_identity_changed');
      testedSha = pr.merge_commit_sha;
    }
    evidence.tested_sha = testedSha;
    let runId = input.run;
    if (!runId) {
      const list = z.object({ workflow_runs: z.array(runSchema) }).parse(api(`${root}/actions/workflows/${source.workflow}/runs?head_sha=${testedSha}&event=push&per_page=1`));
      if (list.workflow_runs.length === 0) return finish('no-run', 'no_matching_run');
      runId = String(list.workflow_runs[0].id);
    }
    const run = runSchema.parse(api(`${root}/actions/runs/${runId}`));
    evidence.run = run;
    if (String(run.id) !== runId || run.head_sha !== testedSha || run.path !== `.github/workflows/${source.workflow}`) return finish('stale', 'run_identity_mismatch');
    if (input.mode === 'head' && run.event === 'pull_request') return finish('stale', 'pr_merge_is_not_exact_head');
    if (input.mode === 'pr-merge' && run.event !== 'pull_request') return finish('stale', 'not_pr_merge_run');
    const collection = z.object({ total_count: z.number().int().nonnegative(), jobs: z.array(jobSchema) })
      .parse(api(`${root}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`));
    evidence.jobs = collection.jobs;
    if (collection.total_count !== collection.jobs.length) return finish('unavailable', 'incomplete_jobs');
    if (collection.jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== testedSha)) return finish('stale', 'job_identity_mismatch');
    if (run.status !== 'completed' || collection.jobs.some(job => job.status !== 'completed')) return finish('pending', 'not_terminal');
    if (run.conclusion === 'cancelled' || collection.jobs.some(job => job.conclusion === 'cancelled')) return finish('cancelled', 'cancelled');
    if (run.conclusion !== 'success' || collection.jobs.some(job => job.conclusion !== 'success' || job.completed_at === null)) return finish('failure', 'unsuccessful_conclusion');
    if (!source.requiredJobs.every(name => collection.jobs.some(job => job.name === name))) return finish('unavailable', 'missing_required_jobs');
    return finish('success', 'all_jobs_succeeded');
  } catch {
    return finish('unavailable', 'github_or_payload_unavailable');
  }
}
