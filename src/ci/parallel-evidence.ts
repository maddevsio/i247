import { parseCheckResult, type CheckResult } from '../quality/check-result.ts';

const branchStages = {
  tests: ['tests', 'build', 'smoke', 'launcher'],
  conformance: ['conformance'],
} as const;

export function integrateBranchEvidence(
  entry: CheckResult,
  branch: keyof typeof branchStages,
  value: unknown,
): CheckResult | null {
  const report = parseCheckResult(value, entry);
  if (!report || report.pr !== entry.pr || report.ref !== entry.ref) return null;
  const entryPlan = entry.stages.find(stage => stage.name === 'plan');
  const branchPlan = report.stages.find(stage => stage.name === 'plan');
  if (!entryPlan || !branchPlan || entryPlan.status !== 'passed' || branchPlan.status !== 'passed'
    || entryPlan.diagnostic !== branchPlan.diagnostic
    || !sameMetrics(entryPlan.metrics, branchPlan.metrics)) return null;
  const names: readonly string[] = branchStages[branch];
  const stages = report.stages.filter(stage => names.includes(stage.name));
  if (entry.stages.some(stage => names.includes(stage.name))) return null;
  if (stages.length !== names.length && !stages.some(stage => stage.status === 'failed')) return null;
  return { ...entry, stages: [...entry.stages, ...stages] };
}

function sameMetrics(left: Record<string, string | number>, right: Record<string, string | number>): boolean {
  return Object.keys(left).length === Object.keys(right).length
    && Object.entries(left).every(([key, value]) => right[key] === value);
}
