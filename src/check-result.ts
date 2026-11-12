/** Dependency-free result shared by pre-install CI, Make and Actions. */
export type CheckStage = {
  name: string; status: 'passed' | 'failed' | 'skipped' | 'unknown';
  duration_ms: number | null; diagnostic: string | null; metrics: Record<string, string | number>;
};
export type CheckResult = {
  version: 1; sha: string; run: string; attempt: string; ref: string; pr: string;
  expected_stages: string[]; stages: CheckStage[]; links: string[];
};

export type CheckBrief = {
  status: 'success' | 'failure' | 'pending' | 'unknown'; sha: string; run: string; attempt: string; identity: string;
  failed_stage: string | null; diagnostic: string; next: string; links: string[]; stages: CheckStage[];
};

export function checkBrief(result: CheckResult): CheckBrief {
  const failed = result.stages.find(stage => stage.status === 'failed');
  const status = failed ? 'failure' : result.expected_stages.length > 0 && result.stages.every(stage => stage.status === 'passed') && result.expected_stages.every(name => result.stages.some(stage => stage.name === name && stage.status === 'passed')) ? 'success' : 'unknown';
  return { status, sha: result.sha, run: result.run, attempt: result.attempt,
    identity: `${result.pr ? `PR #${result.pr}` : result.ref} · ${result.sha.slice(0, 7)}`,
    failed_stage: failed?.name ?? null, diagnostic: failed ? failed.diagnostic ?? 'Diagnostic unavailable' : 'No failure observed',
    next: failed ? `Fix ${failed.name}, run make check locally, then explicitly retry the current candidate if authorized.`
      : status === 'success' ? 'Reuse this verified result; no new CI request needed.' : 'Reconcile missing or unexecuted stages; no passing result is established.',
    links: result.links, stages: result.stages };
}

export function checkMarkdown(brief: CheckBrief) {
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replaceAll('`', '&#96;').replaceAll('\n', '<br>');
  const icon = { success: '✅', failure: '❌', unknown: '❔', pending: '⏳' }[brief.status];
  const rows = brief.stages.map(stage => `| ${escape(stage.name)} | ${{ passed: '✅ passed', failed: '❌ failed', skipped: '⏭ skipped', unknown: '❔ unknown' }[stage.status]} | ${stage.duration_ms === null ? '—' : `${stage.duration_ms} ms`} | ${escape(Object.entries(stage.metrics).map(([key, value]) => `${key}: ${value}`).join('; ') || '—')} |`);
  return [`## ${icon} ${brief.status}: ${escape(brief.identity)}`, '',
    `Candidate: \`${brief.sha}\` · run ${escape(brief.run)} · attempt ${escape(brief.attempt)}`, '',
    ...(brief.failed_stage === null ? [] : [`Failed stage: ${escape(brief.failed_stage)}. ${escape(brief.diagnostic)}`, '']),
    '| Stage | Outcome | Duration | Observed results |', '| --- | --- | --- | --- |', ...rows, '',
    `Next: ${escape(brief.next)}`, '', ...brief.links.map(link => `[Evidence](${link})`), ''].join('\n');
}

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
