import { z } from 'zod';
import { ciApi } from './ci-api.js';
import { ciResult, jobSchema, runSchema, sha, type CiEvidence, type CiInput, type CiJob } from './ci-evidence.js';
import { mergeInputRefusal, requiredJobResult, runIdentityRefusal } from './ci-run-verdict.js';

export type RunObservation = { source: { repository: string; workflow: string }; root: string; input: CiInput; testedSha: string; evidence: CiEvidence; required: string[]; completedJobs: Map<string, CiJob[]> };

export function testedCandidateSha(root: string, input: CiInput) {
  let testedSha = input.sha;
  if (input.mode === 'pr-merge' || input.pr !== '') {
    const pr = z.object({ head: z.object({ sha }), merge_commit_sha: sha.nullable(), state: z.string() }).parse(ciApi(`${root}/pulls/${input.pr}`));
    if (pr.head.sha !== input.sha) return null;
    if (input.mode === 'pr-merge') {
      if (pr.state !== 'open' || pr.merge_commit_sha === null) return null;
      testedSha = pr.merge_commit_sha;
    }
  }
  return testedSha;
}

export function inspectRun(context: RunObservation, runId: string) {
  const { root, source, input, testedSha, evidence, required, completedJobs } = context;
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  evidence.jobs = [];
  const run = runSchema.parse(ciApi(`${root}/actions/runs/${runId}`));
  evidence.run = run;
  const refusal = runIdentityRefusal(run, runId, testedSha, source.workflow, input, evidence.base_sha);
  if (refusal) return finish('stale', refusal);
  const key = JSON.stringify([source.repository, source.workflow, testedSha, runId, run.run_attempt]);
  const cached = run.status === 'completed' ? completedJobs.get(key) : undefined;
  const collection = cached ? { total_count: cached.length, jobs: cached } : z.object({ total_count: z.number().int().nonnegative(), jobs: z.array(jobSchema) })
    .parse(ciApi(`${root}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`));
  evidence.jobs = [...collection.jobs].sort((a, b) => a.id - b.id);
  if (collection.total_count !== collection.jobs.length) return finish('unavailable', 'incomplete_jobs');
  if (collection.jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== (input.mode === 'merge-result' ? run.head_sha : testedSha))) return finish('stale', 'job_identity_mismatch');
  if (input.mode === 'merge-result') {
    const mismatch = mergeInputRefusal(run, collection.jobs.filter(job => required.includes(job.name)), input, testedSha, evidence.base_sha!);
    if (mismatch === 'merge_result_inputs_interrupted') return finish('cancelled', mismatch);
    if (mismatch) return finish(mismatch === 'merge_result_inputs_pending' ? 'pending' : 'stale', mismatch);
  }
  if (run.status === 'completed' && collection.jobs.every(job => job.status === 'completed')) completedJobs.set(key, evidence.jobs);
  return requiredJobResult(evidence, run, collection.jobs, required);
}
