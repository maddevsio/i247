import type { CheckResult, CheckStage } from './check-result.ts';

function resultIdentity(result: CheckResult, identity: Pick<CheckResult, 'sha' | 'run' | 'attempt'>) {
  return result.version === 1 && result.sha === identity.sha && result.run === identity.run && result.attempt === identity.attempt;
}

function resultEnvelope(result: CheckResult) {
  return Array.isArray(result.expected_stages) && result.expected_stages.length > 0
    && result.expected_stages.every(name => typeof name === 'string')
    && typeof result.ref === 'string' && typeof result.pr === 'string' && Array.isArray(result.links)
    && result.links.every(link => typeof link === 'string' && /^https:\/\/github\.com\//.test(link))
    && Array.isArray(result.stages) && result.stages.length > 0;
}

function stageTiming(stage: CheckStage) {
  return (stage.duration_ms === null || typeof stage.duration_ms === 'number'
    && Number.isFinite(stage.duration_ms) && stage.duration_ms >= 0)
    && (stage.diagnostic === null || typeof stage.diagnostic === 'string');
}

function stageMetrics(metrics: CheckStage['metrics']) {
  return typeof metrics === 'object' && metrics !== null && !Array.isArray(metrics)
    && Object.values(metrics).every(value => typeof value === 'string' || typeof value === 'number' && Number.isFinite(value));
}

function validStage(stage: CheckStage, names: Set<string>) {
  return stage && typeof stage.name === 'string' && !names.has(stage.name)
    && ['passed', 'failed', 'skipped', 'unknown'].includes(stage.status)
    && stageTiming(stage) && stageMetrics(stage.metrics);
}

/** Untrusted artifact: validate all display fields and bind to the observed native attempt. */
export function parseCheckResult(value: unknown, identity: Pick<CheckResult, 'sha' | 'run' | 'attempt'>): CheckResult | null {
  if (typeof value !== 'object' || value === null) return null;
  const result = value as CheckResult;
  if (!resultIdentity(result, identity) || !resultEnvelope(result)) return null;
  const names = new Set<string>();
  for (const stage of result.stages) {
    if (!validStage(stage, names)) return null;
    names.add(stage.name);
  }
  return result;
}
