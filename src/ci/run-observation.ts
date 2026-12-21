import { requireDeliveryTarget } from '../github/delivery-target.js';
import { z } from 'zod';
import { ciCollection } from './collection.js';
import { ciApi } from './api.js';
import { ciJobsSchema, ciResult, runSchema, sha, type CiEvidence, type CiInput, type CiJob } from './evidence.js';
import { mergeInputRefusal, requiredJobResult, runIdentityRefusal } from './run-verdict.js';

const candidatePullSchema = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string() }).optional(), merge_commit_sha: sha.nullable(), state: z.string() });

export type RunObservation = { source: { repository: string; workflow: string }; root: string; input: CiInput; testedSha: string; evidence: CiEvidence; required: string[]; completedJobs: Map<string, CiJob[]>; target?: string; prBase?: string };

export function testedCandidate(root: string, input: CiInput, target?: string) {
  if (input.mode !== 'pr-merge' && input.pr === '') return { testedSha: input.sha };
  const pr = candidatePullSchema.parse(ciApi(`${root}/pulls/${input.pr}`));
  if (target) requireDeliveryTarget(target, pr.base?.ref);
  if (pr.head.sha !== input.sha) return null;
  const prBase = pr.base?.ref;
  if (input.mode !== 'pr-merge') return { testedSha: input.sha, prBase };
  if (pr.state !== 'open' || pr.merge_commit_sha === null) return null;
  return { testedSha: pr.merge_commit_sha, prBase };
}

export function inspectRun(context: RunObservation, runId: string, observedRun?: z.infer<typeof runSchema>) {
  const { root, source, input, testedSha, evidence, required, completedJobs } = context;
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  evidence.jobs = [];
  const run = observedRun ?? runSchema.parse(ciApi(`${root}/actions/runs/${runId}`));
  evidence.run = run;
  const refusal = runIdentityRefusal(run, runId, testedSha, source.workflow, input, evidence.base_sha);
  if (refusal) return finish('stale', refusal);
  if (wrongMergeBranch(context, run)) return finish('stale', 'merge_result_identity_mismatch');
  const key = JSON.stringify([source.repository, source.workflow, testedSha, runId, run.run_attempt]);
  const cached = run.status === 'completed' ? completedJobs.get(key) : undefined;
  const jobs = cached ?? ciCollection(`${root}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`, 'jobs', ciJobsSchema);
  if (!jobs) return finish('unavailable', 'incomplete_jobs');
  evidence.jobs = [...jobs].sort((a, b) => a.id - b.id);
  if (jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== (input.mode === 'merge-result' ? run.head_sha : testedSha))) return finish('stale', 'job_identity_mismatch');
  if (input.mode === 'merge-result') {
    const mismatch = mergeInputRefusal(run, jobs.filter(job => required.includes(job.name)), input, testedSha, evidence.base_sha!);
    if (mismatch === 'merge_result_inputs_interrupted') return finish('cancelled', mismatch);
    if (mismatch) return finish(mismatch === 'merge_result_inputs_pending' ? 'pending' : 'stale', mismatch);
  }
  if (run.status === 'completed' && jobs.every(job => job.status === 'completed')) completedJobs.set(key, evidence.jobs);
  return requiredJobResult(evidence, run, jobs, required);
}

function wrongMergeBranch({ input, evidence, target }: RunObservation, run: z.infer<typeof runSchema>) {
  // The earlier head-ref dispatch contract remains valid for default-target projects.
  return input.mode === 'merge-result' && evidence.base_ref !== undefined && (target !== undefined || run.head_sha === evidence.base_sha) && run.head_branch !== evidence.base_ref;
}
