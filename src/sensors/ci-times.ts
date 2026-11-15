import { median } from './timing-summary.js';
import { z } from 'zod';
import { ciApi } from '../ci/ci-api.js';
import { readCheckArtifact, readCiArtifact } from '../ci/ci-brief.js';
import { runSchema } from '../ci/ci-evidence.js';
import type { FactoryConfig } from '../config/config.js';

const filesSchema = z.object({ final: z.literal(true), files: z.array(z.object({ file: z.string(), duration_ms: z.number().finite().nonnegative() })) });

/** Latest successful full dispatch; skip main short passes and selective checks. */
export function ciTimes(config: FactoryConfig, project: string) {
  const source = config.projects[project].githubReadiness?.ciSource;
  if (!source) return { run: null, steps: null, slowestTests: null, maxStepMs: null, maxTestMs: null };
  const root = `repos/${source.repository}`;
  const runs = z.object({ workflow_runs: z.array(runSchema) }).parse(ciApi(`${root}/actions/workflows/${encodeURIComponent(source.workflow)}/runs?event=workflow_dispatch&status=success&per_page=100`));
  for (const run of runs.workflow_runs) {
    const result = fullRun(source.repository, run);
    if (result) return result;
  }
  return { run: null, steps: null, slowestTests: null, maxStepMs: null, maxTestMs: null };
}

function fullRun(repository: string, run: z.infer<typeof runSchema>) {
  const merge = deliveredMerge(repository, run);
  if (!merge) return null;
  const identity = { sha: merge, run: String(run.id), attempt: String(run.run_attempt) };
  const report = readCheckArtifact(repository, identity);
  if (!report?.stages.some(stage => stage.name === 'tests' && stage.status === 'passed')) return null;
  const tests = readCiArtifact(repository, identity.run, `check-${identity.run}-${identity.attempt}`, '_temp/test-progress.json', value => filesSchema.parse(value));
  const steps = report.stages.map(stage => ({ name: stage.name, durationMs: stage.duration_ms }));
  const slowestTests = tests?.files.sort((a, b) => b.duration_ms - a.duration_ms || a.file.localeCompare(b.file)).slice(0, 10) ?? null;
  const durations = steps.flatMap(step => step.durationMs === null ? [] : [step.durationMs]);
  return { medianStepMs: median(durations), medianTestMs: median(slowestTests?.map(test => test.duration_ms) ?? []), run: { ...identity, url: run.html_url }, steps, slowestTests,
    maxStepMs: durations.length ? Math.max(...durations) : null, maxTestMs: slowestTests?.[0]?.duration_ms ?? null };
}

function deliveredMerge(repository: string, run: z.infer<typeof runSchema>) {
  const jobs = z.object({ jobs: z.array(z.object({ steps: z.array(z.object({ name: z.string() })).default([]) })) })
    .parse(ciApi(`repos/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`));
  for (const step of jobs.jobs.flatMap(job => job.steps)) {
    const claim = /^Verify candidate identity · PR #([1-9][0-9]*) · merge ([a-f0-9]{40}) · head ([a-f0-9]{40}) · base ([a-f0-9]{40}) · Checks$/.exec(step.name);
    if (!claim) continue;
    const pull = z.object({ merged_at: z.string().nullable(), head: z.object({ sha: z.string() }) })
      .parse(ciApi(`repos/${repository}/pulls/${claim[1]}`));
    if (pull.merged_at && pull.head.sha === claim[3]) return claim[2];
  }
  return null;
}
