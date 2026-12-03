import type { CheckResult } from '../quality/check-result.ts';
import { computeCiPlan, mergePlanIdentity, selectedPhase } from './ci-plan.ts';

/** Native job success requires this check on its exact merge and workflow attempt. */
export function verifiedMergePlan(result: CheckResult, env: NodeJS.ProcessEnv, expected: string[]): boolean {
  const plan = result.stages.find(stage => stage.name === 'plan');
  if (plan?.status !== 'passed' || result.pr !== env.CANDIDATE_PR) return false;
  if (Object.entries(mergePlanIdentity(env)).some(([key, value]) => plan.metrics[key] !== value)) return false;
  // Re-observe the diff so a recorded skip cannot define its own required phase set.
  const current = computeCiPlan(env);
  const recorded = plan.metrics.phases;
  const full = expected.join(', ');
  const required = expected.filter(name => selectedPhase(current, name)).join(', ');
  if (recorded !== full && recorded !== required) return false;
  const phases = new Set(String(recorded).split(', '));
  return result.stages.every(stage => phasePassed(stage, phases, plan.diagnostic));
}

function phasePassed(stage: CheckResult['stages'][number], required: Set<string>, reason: string | null) {
  return required.has(stage.name) ? stage.status === 'passed'
    : stage.status === 'skipped' && stage.diagnostic === `skipped: ${reason}`;
}
