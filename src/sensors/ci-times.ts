import { median } from './timing-summary.js';
import { z } from 'zod';
import { ciApi } from '../ci/ci-api.js';
import { readCheckArtifact, readCiArtifact } from '../ci/ci-brief.js';
import { runSchema } from '../ci/ci-evidence.js';
import type { FactoryConfig } from '../config/config.js';

const slowTestLimit = 10;
const slowStepLimit = 3;

const successfulRunsSchema = z.object({ workflow_runs: z.array(runSchema) });
const runJobsSchema = z.object({ jobs: z.array(z.object({ steps: z.array(z.object({ name: z.string() })).default([]) })) });

const filesSchema = z.object({ final: z.literal(true), files: z.array(z.object({ file: z.string(), duration_ms: z.number().nonnegative() })) });
const unknown = { run: null, steps: null, slowestTests: null, maxStepMs: null, maxTestMs: null };

/** Latest green full candidate and main runs; short passes cannot supply a test profile. */
export function ciTimes(config: FactoryConfig) {

  const source = config.githubReadiness?.ciSource;
  if (!source) return { ...unknown, candidate: null, main: null };
  const root = `repos/${source.repository}`;
  const latest = (event: string) => {
    const runs = successfulRunsSchema.parse(ciApi(`${root}/actions/workflows/${encodeURIComponent(source.workflow)}/runs?event=${event}&status=success&per_page=100`));
    for (const run of runs.workflow_runs) {
      const sha = event.startsWith('push') ? run.head_sha : candidateSha(source.repository, run);
      if (!sha) continue;
      const result = fullRun(source.repository, run, sha);
      if (result) return result;
    }
    return null;
  };
  const candidate = latest('workflow_dispatch');
  const main = latest('push&branch=main');
  return { ...(candidate ?? unknown), candidate, main };
}

function fullRun(repository: string, run: z.infer<typeof runSchema>, sha: string) {
  const identity = { sha, run: String(run.id), attempt: String(run.run_attempt) };
  const report = readCheckArtifact(repository, identity);
  if (!report?.stages.some(stage => stage.name === 'tests' && stage.status === 'passed')) return null;
  const tests = readCiArtifact(repository, identity.run, `check-${identity.run}-${identity.attempt}`, '_temp/test-progress.json', value => filesSchema.parse(value));
  const steps = report.stages.map(stage => ({ name: stage.name, durationMs: stage.duration_ms }));
  const slowestTests = tests?.files.sort((a, b) => b.duration_ms - a.duration_ms || a.file.localeCompare(b.file)).slice(0, slowTestLimit) ?? null;
  const durations = steps.flatMap(step => step.durationMs === null ? [] : [step.durationMs]);
  const topSteps = steps.filter(step => step.durationMs !== null).sort((a, b) => b.durationMs! - a.durationMs! || a.name.localeCompare(b.name)).slice(0, slowStepLimit);
  return { medianStepMs: median(durations), medianTestMs: median(slowestTests?.map(test => test.duration_ms) ?? []), run: { ...identity, url: run.html_url }, steps, topSteps, slowestTests,
    maxStepMs: durations.length ? Math.max(...durations) : null, maxTestMs: slowestTests?.[0]?.duration_ms ?? null };
}

function candidateSha(repository: string, run: z.infer<typeof runSchema>) {
  const jobs = runJobsSchema
    .parse(ciApi(`repos/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`));
  for (const step of jobs.jobs.flatMap(job => job.steps)) {
    const claim = /^Verify candidate identity · PR #([1-9][0-9]*) · merge ([a-f0-9]{40}) · head ([a-f0-9]{40}) · base ([a-f0-9]{40}) · Checks$/.exec(step.name);
    if (claim) return claim[2];
    if ((step.name === 'Verify candidate identity' || step.name.startsWith('Verify candidate identity · Batch PR #'))
      && run.head_branch === `i247/batch/${run.head_sha}`) return run.head_sha;
  }
  return null;
}
