import { repositoryAlias } from '../github/repository-alias.js';
import { z } from 'zod';
import { ciEvidence, ciResult, jobSchema, requestSchema, runSchema } from '../ci/ci-evidence.js';
import { requiredJobResult } from '../ci/ci-run-verdict.js';
import { githubCompleteConnection as boardConnection } from '../github/github-graphql-pagination.js';
import { ciApi } from '../ci/ci-api.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';

export class BoardCiObservationError extends Error {}

const workflowRun = z.object({ url: z.string(), event: z.string(), runAttempt: z.number().int().positive(), createdAt: z.string(), updatedAt: z.string(), file: z.object({ path: z.string() }), workflow: z.object({ name: z.string() }) });
const check = z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable(), startedAt: z.string().nullable(), completedAt: z.string().nullable(), detailsUrl: z.string().nullable(), url: z.string() });
const suite = z.object({ app: z.object({ slug: z.string() }).nullable(), status: z.string(), conclusion: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(), workflowRun: workflowRun.nullable(), checkRuns: boardConnection(check) });
const commit = z.object({ oid: z.string(), checkSuites: boardConnection(suite) });
type Suite = z.infer<typeof suite>;

function candidateRun(row: Suite, sha: string) {
  const run = row.workflowRun!;
  const id = Number(run.url.split('/').at(-1));
  return runSchema.parse({ id, head_sha: sha, head_branch: '', path: run.file.path, event: run.event.toLowerCase(), run_attempt: run.runAttempt,
    status: row.status.toLowerCase(), conclusion: row.conclusion?.toLowerCase() ?? null, created_at: run.createdAt, updated_at: run.updatedAt, html_url: run.url });
}

/** CheckRun has no runAttempt: verify only job/attempt ownership with REST, not run discovery. */
function attemptJobs(settings: Pick<ReadinessConfig, 'repository'>, run: z.infer<typeof runSchema>, sha: string, checks: z.infer<typeof check>[]) {
  const collection = z.object({ total_count: z.number(), jobs: z.array(jobSchema) }).parse(ciApi(`repos/${settings.repository}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`));
  if (collection.total_count !== collection.jobs.length) throw new BoardCiObservationError('Incomplete job attempt');
  if (collection.jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== sha)) throw new BoardCiObservationError('Job attempt identity mismatch');
  return collection.jobs.map(job => {
    const observed = checks.find(row => repositoryAlias(row.detailsUrl ?? '') === repositoryAlias(job.html_url));
    if (!observed || observed.name !== job.name) throw new BoardCiObservationError('GraphQL job evidence URL mismatch');
    return { ...job, status: observed.status.toLowerCase(), conclusion: observed.conclusion?.toLowerCase() ?? null, started_at: observed.startedAt, completed_at: observed.completedAt };
  });
}

export function boardCi(settings: Pick<ReadinessConfig, 'repository' | 'requiredChecks' | 'ciSource'>, sha: string, payload: unknown) {
  const input = requestSchema.parse({ sha });
  const { evidence, source, required } = ciEvidence(settings, { sha }, input);
  if (!source) return ciResult(evidence, 'unavailable', 'unconfigured');
  const data = commit.parse(payload);
  if (data.oid !== sha) throw new BoardCiObservationError('Board CI head changed');
  evidence.tested_sha = sha;
  const runs = data.checkSuites.nodes.filter(row => row.app?.slug === 'github-actions' && row.workflowRun && row.workflowRun.file.path === `.github/workflows/${source.workflow}`)
    .map(row => candidateRun(row, sha)).filter(run => ['push', 'workflow_dispatch'].includes(run.event)).sort((a, b) => b.id - a.id);
  const checks = data.checkSuites.nodes.flatMap(row => row.checkRuns.nodes);
  const successful = runs.filter(run => run.status === 'completed' && run.conclusion === 'success');
  let prior: ReturnType<typeof ciResult> | undefined;
  for (const run of [...successful, ...runs.filter(run => !successful.includes(run))]) {
    evidence.run = run;
    evidence.jobs = attemptJobs(settings, run, sha, checks);
    const result = requiredJobResult(evidence, run, evidence.jobs, required);
    if (result.status === 'success') return result;
    if (!prior || result.status === 'pending') prior = result;
  }
  return prior ?? ciResult(evidence, 'no-run', 'no_matching_run');
}
