import { z } from 'zod';
import { ciApi } from '../ci/ci-api.js';
import { ciEvidence, ciResult, requestSchema, runSchema, jobSchema, type CiConfig, type CiRun } from '../ci/ci-evidence.js';
import { mergeInputRefusal, requiredJobResult, runIdentityRefusal } from '../ci/ci-run-verdict.js';
import { parallelGithubReads } from '../github/github-parallel-read.js';
import { githubGraphqlRequest } from '../github/github-graphql.js';

function candidateRun(settings: CiConfig, pull: { number: number; head: { sha: string } }, runs: CiRun[]) {
  return runs.filter(run => run.event === 'workflow_dispatch' && run.path === `.github/workflows/${settings.ciSource!.workflow}`
    && new RegExp(`^PR #${pull.number} · merge [a-f0-9]+ · head (${pull.head.sha}|${pull.head.sha.slice(0, 7)}) · base [a-f0-9]+ · Checks$`).test(run.display_title ?? ''))
    .sort((a, b) => Number(b.conclusion === 'success') - Number(a.conclusion === 'success') || b.id - a.id)[0];
}

function candidateEvidence(settings: CiConfig, pull: { number: number; head: { sha: string } }, run: CiRun | undefined, jobs: unknown) {
  const input = requestSchema.parse({ sha: pull.head.sha, pr: String(pull.number), mode: 'merge-result' });
  const { evidence, required } = ciEvidence(settings, {}, input);
  if (!run) return { input, evidence, required, tuple: null };
  const collection = z.object({ total_count: z.number(), jobs: z.array(jobSchema) }).parse(jobs);
  evidence.run = run;
  evidence.jobs = collection.jobs;
  const names = [run.display_title!, ...collection.jobs.filter(job => required.includes(job.name)).flatMap(job => job.steps ?? []).map(step => step.name.replace(/^Verify candidate identity · /, ''))];
  const match = names.map(name => /^PR #([1-9][0-9]*) · merge ([a-f0-9]{40}) · head ([a-f0-9]{40}) · base ([a-f0-9]{40}) · Checks$/.exec(name)).find(match => match?.[1] === input.pr && match[3] === input.sha);
  const tuple = match && collection.total_count === collection.jobs.length && collection.jobs.every(job => job.run_id === run.id && job.run_attempt === run.run_attempt && job.head_sha === run.head_sha)
    && !runIdentityRefusal(run, String(run.id), match[2], evidence.workflow!, input, match[4]) && !mergeInputRefusal(run, collection.jobs.filter(job => required.includes(job.name)), input, match[2], match[4]) ? { merge: match[2], base: match[4] } : null;
  return { input, evidence, required, tuple };
}

/** Recent run discovery is shared; merge parents are verified in one GraphQL batch. */
export function boardMergeObservations(settings: CiConfig, pulls: { number: number; head: { sha: string } }[]) {
  const source = settings.ciSource;
  const runs = source ? z.object({ workflow_runs: z.array(runSchema) }).parse(ciApi(`repos/${source.repository}/actions/workflows/${source.workflow}/runs?per_page=100&page=1`)).workflow_runs : [];
  const selected = pulls.map(pull => ({ pull, run: candidateRun(settings, pull, runs) }));
  const paths = selected.flatMap(({ run }) => run ? [`repos/${source!.repository}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`] : []);
  const jobs = paths.length ? parallelGithubReads(paths) : [];
  const observations = selected.map(({ pull, run }) => candidateEvidence(settings, pull, run, run ? jobs.shift() : null));
  const merges = [...new Set(observations.flatMap(row => row.tuple ? [row.tuple.merge] : []))];
  const [owner, name] = (source?.repository ?? '').split('/');
  const payload = merges.length ? z.object({ repository: z.record(z.string(), z.object({ oid: z.string(), parents: z.object({ nodes: z.array(z.object({ oid: z.string() })) }) }).nullable()) }).parse(githubGraphqlRequest(
    `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${merges.map(merge => `m${merge}:object(oid:"${merge}"){...on Commit{oid parents(first:3){nodes{oid}}}}`).join(' ')}} rateLimit{cost remaining resetAt}}`, { owner, name })).repository : {};
  return observations.map(({ input, evidence, required, tuple }) => {
    const commit = tuple ? payload[`m${tuple.merge}`] : null;
    const verified = tuple && commit?.oid === tuple.merge && commit.parents.nodes.length === 2 && commit.parents.nodes[0].oid === tuple.base && commit.parents.nodes[1].oid === input.sha;
    if (verified) { evidence.tested_sha = tuple.merge; evidence.base_sha = tuple.base; }
    return [`${input.sha}:${input.pr}`, verified ? requiredJobResult(evidence, evidence.run!, evidence.jobs, required) : ciResult(evidence, 'unavailable', source ? 'recent_board_observation_only_use_ci_status' : 'unconfigured')] as const;
  });
}
