import { deliveryTargetRef, requireDeliveryTarget } from '../github/delivery-target.js';
import { abbreviateCommitSha, mergeParentCount } from '../model/git-identity.js';
import { z } from 'zod';
import { ciCollection } from './collection.js';
import { ciApi } from './api.js';
import { ciJobsSchema, ciResult, runSchema, sha } from './evidence.js';
import { mergeResultTitle } from './merge-result.js';
import { inspectRun, type RunObservation } from './run-observation.js';

const retainedPullSchema = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string(), repo: z.object({ default_branch: z.string().min(1) }).optional() }).optional() });
const headCommitSchema = z.object({ commit: z.object({ committer: z.object({ date: z.iso.datetime() }) }) });
const workflowRunsSchema = z.object({ total_count: z.number(), workflow_runs: z.array(runSchema) });
const workflowRunPageSize = 100;

const retainedCommitSchema = z.object({ sha, parents: z.array(z.object({ sha })) });

type Context = Omit<RunObservation, 'testedSha'>;

/** Head evidence may retain an older base; delivery independently checks the live tuple. */
export function retainedMergeCi(context: Context, pinned?: { merge: string; base: string }) {
  const { root, input, evidence, target } = context;
  const pull = retainedPullSchema.parse(ciApi(`${root}/pulls/${input.pr}`));
  const ref = deliveryTargetRef(root, ciApi, target, pull.base?.repo?.default_branch);
  requireDeliveryTarget(ref, pull.base?.ref);
  evidence.base_ref = ref;
  if (pull.head.sha !== input.sha) return ciResult(evidence, 'stale', 'pr_identity_changed');
  let fallback: ReturnType<typeof inspectRun> | null = null;
  let found = false;
  for (const run of candidateRuns(context)) {
    found = true;
    const tuple = pinned ? verifiedTuple(context, pinned) : retainedTuple(context, run);
    if (!tuple) continue;
    const result = inspectRun({ ...context, testedSha: tuple.merge, evidence: { ...evidence, tested_sha: tuple.merge, base_sha: tuple.base } }, input.run || String(run.id), run);
    if (result.status === 'stale') continue;
    if (result.status === 'success' || input.run) return result;
    fallback ??= result;
  }
  return fallback ?? (found ? null : ciResult(evidence, 'no-run', 'no_matching_run'));
}

function retainedTuple(context: Context, run: z.infer<typeof runSchema>) {
  const { root, input, required } = context;
  const jobs = ciCollection(`${root}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`, 'jobs', ciJobsSchema);
  if (!jobs) return null;
  const names = [run.display_title, ...jobs.filter(job => required.includes(job.name)).flatMap(job => job.steps ?? []).map(step => step.name.replace(/^Verify candidate identity · /, ''))];
  for (const name of names) {
    const match = /^PR #([1-9][0-9]*) · merge ([a-f0-9]{40}) · head ([a-f0-9]{40}) · base ([a-f0-9]{40}) · Checks$/.exec(name ?? '');
    if (!match || match[1] !== input.pr || match[3] !== input.sha) continue;
    const [, , merge, , base] = match;
    if (![true, false].some(short => run.display_title === mergeResultTitle(input.pr, merge, input.sha, base, short))) continue;
    const tuple = verifiedTuple(context, { merge, base });
    if (tuple) return tuple;
  }
  return null;
}

function* candidateRuns({ root, input, source }: Context) {
  if (input.run) { yield runSchema.parse(ciApi(`${root}/actions/runs/${input.run}`)); return; }
  const head = headCommitSchema.parse(ciApi(`${root}/commits/${input.sha}`));
  const since = head.commit.committer.date;
  for (let page = 1; ; page++) {
    const list = workflowRunsSchema.parse(ciApi(`${root}/actions/workflows/${source.workflow}/runs?event=workflow_dispatch&created=${encodeURIComponent(`>=${since}`)}&per_page=${workflowRunPageSize}&page=${page}`));
    const candidates = list.workflow_runs.filter(run => Date.parse(run.created_at) >= Date.parse(since) && run.event === 'workflow_dispatch' && run.path === `.github/workflows/${source.workflow}`
      && new RegExp(`^PR #${input.pr} · merge [a-f0-9]+ · head (${input.sha}|${abbreviateCommitSha(input.sha)}) · base [a-f0-9]+ · Checks$`).test(run.display_title ?? ''));
    yield* candidates.sort((a, b) => Number(b.conclusion === 'success') - Number(a.conclusion === 'success') || b.id - a.id);
    if (!list.workflow_runs.length || list.workflow_runs.some(run => Date.parse(run.created_at) < Date.parse(since)) || page * workflowRunPageSize >= list.total_count) return;
  }
}

function verifiedTuple({ root, input }: Context, tuple: { merge: string; base: string }) {
  const commit = retainedCommitSchema.parse(ciApi(`${root}/commits/${tuple.merge}`));
  return commit.sha === tuple.merge && commit.parents.length === mergeParentCount && commit.parents[0].sha === tuple.base && commit.parents[1].sha === input.sha ? tuple : null;
}
