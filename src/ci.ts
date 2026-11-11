import { githubSpawn as spawnSync, rethrowGithubRateLimit } from './github-process.js';
import { z } from 'zod';
import { candidateTitle } from './ci-identity.js';
import type { FactoryConfig } from './config.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const id = z.number().int().positive();
const timestamp = z.iso.datetime();
const state = { status: z.string(), conclusion: z.string().nullable() };
const runSchema = z.object({
  id, head_sha: sha, head_branch: z.string(), path: z.string(), event: z.string(), run_attempt: id,
  ...state, created_at: timestamp, updated_at: timestamp, html_url: z.url(),
});
const jobSchema = z.object({
  id, run_id: id, run_attempt: id, head_sha: sha, name: z.string(), ...state,
  steps: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() })).optional(),
  started_at: timestamp.nullable(), completed_at: timestamp.nullable(),
  html_url: z.url(), runner_name: z.string().nullable(), labels: z.array(z.string()),
});
const requestSchema = z.object({
  sha, run: z.string().regex(/^[1-9][0-9]*$/).or(z.literal('')).default(''),
  mode: z.enum(['head', 'pr-merge']).default('head'),
  pr: z.string().regex(/^[1-9][0-9]*$/).or(z.literal('')).default(''),
}).refine(input => input.mode === 'head' || input.pr !== '' && input.run !== '', 'pr-merge requires PR and run');
type Status = 'no-run' | 'pending' | 'success' | 'failure' | 'cancelled' | 'timed_out' | 'stale' | 'unavailable';

function api(path: string): unknown {
  const result = spawnSync('gh', ['api', '--hostname', 'github.com', path], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('github_unavailable');
  return JSON.parse(result.stdout);
}

/** One explicit authenticated observation; no watcher, cache, polling or production writes. */
export function ciSnapshot(config: { ciSource?: NonNullable<FactoryConfig['projects'][string]['githubReadiness']>['ciSource'] } & Partial<Pick<FactoryConfig, 'projects'>>, request: { sha?: string; run?: string; mode?: string; pr?: string; project?: string }, completedJobs = new Map<string, z.infer<typeof jobSchema>[]>()) {
  const input = requestSchema.parse(request);
  if (request.project !== undefined && (!request.project || !config.projects || !Object.hasOwn(config.projects, request.project))) throw new Error('Unknown project');
  const source = request.project === undefined ? config.ciSource : config.projects![request.project].githubReadiness?.ciSource;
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
    if (input.mode === 'pr-merge' || input.pr !== '') {
      const pr = z.object({ head: z.object({ sha }), merge_commit_sha: sha.nullable(), state: z.string() }).parse(api(`${root}/pulls/${input.pr}`));
      if (pr.head.sha !== input.sha) return finish('stale', 'pr_identity_changed');
      if (input.mode === 'pr-merge') {
        if (pr.state !== 'open' || pr.merge_commit_sha === null) return finish('stale', 'pr_identity_changed');
        testedSha = pr.merge_commit_sha;
      }
    }
    evidence.tested_sha = testedSha;
    const inspect = (runId: string) => {
      evidence.jobs = [];
      const run = runSchema.parse(api(`${root}/actions/runs/${runId}`));
      evidence.run = run;
      if (String(run.id) !== runId || run.head_sha !== testedSha || run.path !== `.github/workflows/${source.workflow}`) return finish('stale', 'run_identity_mismatch');
      if (input.mode === 'head' && run.event === 'pull_request') return finish('stale', 'pr_merge_is_not_exact_head');
      if (input.mode === 'head' && !['push', 'workflow_dispatch'].includes(run.event)) return finish('stale', 'unsupported_head_event');
      if (input.mode === 'pr-merge' && run.event !== 'pull_request') return finish('stale', 'not_pr_merge_run');
      const key = JSON.stringify([source.repository, source.workflow, testedSha, runId, run.run_attempt]);
      const cached = run.status === 'completed' ? completedJobs.get(key) : undefined;
      const collection = cached ? { total_count: cached.length, jobs: cached } : z.object({ total_count: z.number().int().nonnegative(), jobs: z.array(jobSchema) })
        .parse(api(`${root}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`));
      evidence.jobs = [...collection.jobs].sort((a, b) => a.id - b.id);
      if (collection.total_count !== collection.jobs.length) return finish('unavailable', 'incomplete_jobs');
      if (collection.jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== testedSha)) return finish('stale', 'job_identity_mismatch');
      if (run.status === 'completed' && collection.jobs.every(job => job.status === 'completed')) completedJobs.set(key, evidence.jobs);
      if (run.status !== 'completed' || collection.jobs.some(job => job.status !== 'completed')) return finish('pending', collection.jobs.some(job => job.status === 'in_progress' && job.started_at !== null && Date.now() - Date.parse(job.started_at) > (source.timeoutMinutes ?? 20) * 60000) ? 'timeout_budget_exceeded' : 'not_terminal');
      if (run.conclusion === 'timed_out' || collection.jobs.some(job => job.conclusion === 'timed_out')) return finish('timed_out', 'timed_out');
      if (run.conclusion === 'cancelled' || collection.jobs.some(job => job.conclusion === 'cancelled')) return finish('cancelled', 'cancelled');
      if (run.conclusion !== 'success' || collection.jobs.some(job => job.conclusion !== 'success' || job.completed_at === null)) return finish('failure', 'unsuccessful_conclusion');
      if (!source.requiredJobs.every(name => collection.jobs.some(job => job.name === name))) return finish('unavailable', 'missing_required_jobs');
      return finish('success', 'all_jobs_succeeded');
    };
    if (input.run) return inspect(input.run);
    const list = z.object({ total_count: z.number().int().nonnegative(), workflow_runs: z.array(runSchema) })
      .parse(api(`${root}/actions/workflows/${source.workflow}/runs?head_sha=${testedSha}&per_page=100`));
    if (list.total_count !== list.workflow_runs.length) return finish('unavailable', 'incomplete_runs');
    const candidates = list.workflow_runs.filter(run => ['push', 'workflow_dispatch'].includes(run.event)).sort((a, b) => b.id - a.id);
    if (candidates.length === 0) return finish('no-run', 'no_matching_run');
    // A separate cancellation/pending run does not invalidate verified green at this SHA.
    const successful = candidates.filter(run => run.status === 'completed' && run.conclusion === 'success');
    let prior: ReturnType<typeof finish> | undefined;
    for (const candidate of successful) {
      prior = inspect(String(candidate.id));
      if (prior.status === 'success') return prior;
    }
    const current = candidates.find(run => run.status !== 'completed') ?? candidates.find(run => !successful.includes(run));
    return current ? inspect(String(current.id)) : prior!;
  } catch (error) {
    rethrowGithubRateLimit(error);
    return finish('unavailable', 'github_or_payload_unavailable');
  }
}

/** Guidance only: callers/operators explicitly execute a command after checking this observation. */
export function ciNext(evidence: ReturnType<typeof ciSnapshot>, ref: string, pr = '') {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const base = { cancel: null, sha: evidence.candidate_sha, ref, run: evidence.run?.html_url ?? null,
    ref_url: ref ? `https://github.com/${evidence.repository}/tree/${encodeURIComponent(ref)}` : null };
  if (evidence.status === 'success') return { ...base, state: 'verified-green', command: null, inspect: null, next: 'Reuse existing current-SHA green; no CI request needed' };
  const dispatch = () => ref ? `gh workflow run ${quote(evidence.workflow!)} --repo ${quote(evidence.repository!)} --ref ${quote(ref)} --field expected_sha=${quote(evidence.candidate_sha)} ${Object.entries(candidateTitle(evidence.candidate_sha, ref, pr)).map(([key, value]) => `--field ${key}=${quote(value)}`).join(' ')}` : null;
  if (evidence.reason === 'timeout_budget_exceeded') return { ...base, state: 'stuck?',
    cancel: `gh run cancel ${evidence.run!.id} --repo ${quote(evidence.repository!)}`, command: dispatch(), inspect: null,
    next: 'Running job exceeds its timeout budget; inspect and explicitly cancel, confirm termination, then re-dispatch if authorized' };
  if (evidence.status === 'timed_out') return { ...base, state: 'manual-retry', command: dispatch(), inspect: null,
    next: 'Run timed_out; inspect the timeout before explicitly re-dispatching this exact candidate if authorized' };
  if (evidence.status === 'pending') return { ...base, state: 'wait', command: null, inspect: null, next: 'Wait for this existing run; do not dispatch a duplicate' };
  if (evidence.status === 'failure' || evidence.status === 'cancelled') return { ...base, state: 'manual-retry',
    command: `gh run rerun ${evidence.run!.id} --repo ${quote(evidence.repository!)}`,
    inspect: `gh run view ${evidence.run!.id} --repo ${quote(evidence.repository!)} --log-failed`,
    next: 'Use the failure brief, fix the failed check and run make check locally, then explicitly retry this current-SHA attempt if authorized; cancellation is not source failure' };
  if ((evidence.status === 'no-run' || evidence.status === 'stale') && ref) return { ...base, state: 'needs-ci', inspect: null,
    command: dispatch(),
    next: 'After the final local gate, explicitly dispatch the current ref with this expected SHA; never rerun an old SHA as proof' };
  return { ...base, state: 'unavailable', command: null, inspect: null, next: 'Reconcile unavailable CI observation; do not infer missing CI or submit a duplicate' };
}
