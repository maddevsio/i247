import { z } from 'zod';
import { ciCollection } from './ci-collection.js';
import { ciApi } from './ci-api.js';
import { ciJobsSchema, ciResult, runSchema, sha, type CiEvidence, type CiInput, type CiJob } from './ci-evidence.js';
import { mergeInputRefusal, requiredJobResult, runIdentityRefusal } from './ci-run-verdict.js';

const candidatePullSchema = z.object({ head: z.object({ sha }), merge_commit_sha: sha.nullable(), state: z.string() });

export type RunObservation = { source: { repository: string; workflow: string }; root: string; input: CiInput; testedSha: string; evidence: CiEvidence; required: string[]; completedJobs: Map<string, CiJob[]> };

export function testedCandidateSha(root: string, input: CiInput) {
  let testedSha = input.sha;
  if (input.mode === 'pr-merge' || input.pr !== '') {
    const pr = candidatePullSchema.parse(ciApi(`${root}/pulls/${input.pr}`));
    if (pr.head.sha !== input.sha) return null;
    if (input.mode === 'pr-merge') {
      if (pr.state !== 'open' || pr.merge_commit_sha === null) return null;
      testedSha = pr.merge_commit_sha;
    }
  }
  return testedSha;
}

export function inspectRun(context: RunObservation, runId: string, observedRun?: z.infer<typeof runSchema>) {
  const { root, source, input, testedSha, evidence, required, completedJobs } = context;
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  evidence.jobs = [];
  const run = observedRun ?? runSchema.parse(ciApi(`${root}/actions/runs/${runId}`));
  evidence.run = run;
  const refusal = runIdentityRefusal(run, runId, testedSha, source.workflow, input, evidence.base_sha);
  if (refusal) return finish('stale', refusal);
  const key = JSON.stringify([source.repository, source.workflow, testedSha, runId, run.run_attempt]);
  const cached = run.status === 'completed' ? completedJobs.get(key) : undefined;
  const jobs = cached ?? ciCollection(`${root}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`, 'jobs', ciJobsSchema);
  if (!jobs) return finish('unavailable', 'incomplete_jobs');
  evidence.jobs = [...jobs].sort((a, b) => a.id - b.id);
  if (jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== (input.mode === 'merge-result' ? run.head_sha : testedSha))) return finish('stale', 'job_identity_mismatch');
  if (input.mode === 'merge-result') {
    const mismatch = mergeInputRefusal(run, jobs.filter(job => required.includes(job.name)), input, testedSha, evidence.base_sha!);
    if (mismatch === 'merge_result_inputs_interrupted') {
      return run.conclusion === 'startup_failure' ? finish('failure', 'startup_failure') : finish('cancelled', mismatch);
    }
    if (mismatch) return finish(mismatch === 'merge_result_inputs_pending' ? 'pending' : 'stale', mismatch);
  }
  if (run.status === 'completed' && jobs.every(job => job.status === 'completed')) completedJobs.set(key, evidence.jobs);
  return requiredJobResult(evidence, run, jobs, required);
}
