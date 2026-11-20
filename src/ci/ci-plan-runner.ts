import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCheckResult } from '../quality/check-result.ts';
import { persistCheck } from '../quality/check-execution.ts';
import { checkDocumentation } from './ci-documentation.ts';
import { computeCiPlan, mergePlanIdentity, selectedPhase } from './ci-plan.ts';

/** Loaded only by the plan phase; install remains independently runnable. */
export function runCiPlan(env: NodeJS.ProcessEnv): boolean {
  const path = join(env.RUNNER_TEMP!, 'ci-result.json');
  const identity = { sha: env.EXPECTED_MERGE || env.GITHUB_SHA!, run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT! };
  const result = parseCheckResult(JSON.parse(readFileSync(path, 'utf8')), identity);
  if (!result) throw new Error('CI plan requires verified candidate identity');
  if (!result.stages.some(stage => stage.name === 'identity' && stage.status === 'passed')) throw new Error('CI plan requires verified candidate identity');
  const plan = computeCiPlan(env);
  const [first, ...rest] = result.expected_stages.filter(name => name !== 'conformance');
  result.expected_stages = [first, 'plan', ...rest, 'smoke', 'launcher', 'conformance'];
  const selected = (name: string) => selectedPhase(plan, name);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `selective=${plan.selective}\nconformance=${selected('conformance')}\n`
    + `static=${selected('organisation')}\nconfiguration=${selected('configuration')}\n`);
  result.stages.push({ name: 'plan', status: 'passed', duration_ms: 0, diagnostic: plan.reason,
    metrics: { reason: plan.reason, phases: result.expected_stages.filter(selected).join(', '), ...(env.EXPECTED_MERGE ? mergePlanIdentity(env) : {}) } });
  for (const name of result.expected_stages.filter(name => !selected(name))) {
    const reason = name === 'conformance' && plan.behindMain ? 'head behind main' : plan.reason;
    result.stages.push({ name, status: 'skipped', duration_ms: null, diagnostic: `skipped: ${reason}`, metrics: { reason } });
  }
  if (plan.selective && selected('organisation')) checkDocumentation(plan.files);
  persistCheck(path, result);
  return true;
}
