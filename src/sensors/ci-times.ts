import { z } from 'zod';
import { ciApi } from '../ci/ci-api.js';
import { readCheckArtifact, readCiArtifact } from '../ci/ci-brief.js';
import { runSchema } from '../ci/ci-evidence.js';
import type { FactoryConfig } from '../config/config.js';

const filesSchema = z.object({ final: z.literal(true), files: z.array(z.object({ file: z.string(), duration_ms: z.number().finite().nonnegative() })) });

/** Latest successful default-branch push; artifacts remain optional telemetry. */
export function ciTimes(config: FactoryConfig, project: string) {
  const source = config.projects[project].githubReadiness?.ciSource;
  if (!source) return { run: null, steps: null, slowestTests: null, maxStepMs: null, maxTestMs: null };
  const root = `repos/${source.repository}`;
  const branch = z.object({ default_branch: z.string() }).parse(ciApi(root)).default_branch;
  const runs = z.object({ workflow_runs: z.array(runSchema) }).parse(ciApi(`${root}/actions/workflows/${encodeURIComponent(source.workflow)}/runs?branch=${encodeURIComponent(branch)}&event=push&status=success&per_page=1`));
  const run = runs.workflow_runs[0];
  if (!run) return { run: null, steps: null, slowestTests: null, maxStepMs: null, maxTestMs: null };
  const identity = { sha: run.head_sha, run: String(run.id), attempt: String(run.run_attempt) };
  const report = readCheckArtifact(source.repository, identity);
  const tests = readCiArtifact(source.repository, identity.run, `check-${identity.run}-${identity.attempt}`, '_temp/test-progress.json', value => filesSchema.parse(value));
  const steps = report?.stages.map(stage => ({ name: stage.name, durationMs: stage.duration_ms })) ?? null;
  const slowestTests = tests?.files.sort((a, b) => b.duration_ms - a.duration_ms || a.file.localeCompare(b.file)).slice(0, 10) ?? null;
  const durations = steps?.flatMap(step => step.durationMs === null ? [] : [step.durationMs]) ?? [];
  return { run: { ...identity, url: run.html_url }, steps, slowestTests,
    maxStepMs: durations.length ? Math.max(...durations) : null, maxTestMs: slowestTests?.[0]?.duration_ms ?? null };
}
