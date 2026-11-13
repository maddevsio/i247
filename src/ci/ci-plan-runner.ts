import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCheckResult } from '../quality/check-result.ts';
import { persistCheck } from '../quality/check-execution.ts';
import { checkDocumentation } from './ci-documentation.ts';
import { computeCiPlan, selectedPhase } from './ci-plan.ts';

/** Loaded only by the plan phase; install remains independently runnable. */
export function runCiPlan(env: NodeJS.ProcessEnv): boolean {
  const path = join(env.RUNNER_TEMP!, 'ci-result.json');
  const identity = { sha: env.EXPECTED_MERGE || env.GITHUB_SHA!, run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT! };
  const result = parseCheckResult(JSON.parse(readFileSync(path, 'utf8')), identity);
  if (!result) throw new Error('CI plan requires verified candidate identity');
  const plan = computeCiPlan(env);
  result.expected_stages = [...new Set([...result.expected_stages, 'plan', 'smoke', 'launcher', 'conformance'])];
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `selective=${plan.selective}\nconformance=${selectedPhase(plan, 'conformance')}\n`);
  result.stages.push({ name: 'plan', status: 'passed', duration_ms: 0, diagnostic: plan.reason,
    metrics: { reason: plan.reason, phases: result.expected_stages.filter(name => selectedPhase(plan, name)).join(', ') } });
  for (const name of result.expected_stages.filter(name => !selectedPhase(plan, name))) {
    const reason = name === 'conformance' && plan.behindMain ? 'head behind main' : plan.reason;
    result.stages.push({ name, status: 'skipped', duration_ms: null, diagnostic: `skipped: ${reason}`, metrics: { reason } });
  }
  if (plan.selective) checkDocumentation(plan.files);
  persistCheck(path, result);
  return true;
}
