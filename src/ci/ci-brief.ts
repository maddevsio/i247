import { bytesPerMebibyte } from '../model/byte-units.js';
import { failedStepTail } from './ci-step-failure.js';
import { githubSpawn as spawnSync, rethrowGithubRateLimit } from '../github/github-process.js';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkBrief, parseCheckResult } from '../quality/check-result.js';
import type { CheckBrief, CheckResult } from '../quality/check-result.js';
import type { ciSnapshot, ciNext } from './ci.js';

/** Optional, bounded diagnostic artifact. Native identity/conclusions remain the gate authority. */
export function readCheckArtifact(repository: string, identity: Pick<CheckResult, 'sha' | 'run' | 'attempt'>): CheckResult | null {
  return readCiArtifact(repository, identity.run, `ci-result-${identity.run}-${identity.attempt}`, 'ci-result.json', value => parseCheckResult(value, identity));
}

/** Read optional retained telemetry using the existing bounded download boundary. */
export function readCiArtifact<T>(repository: string, run: string, name: string, file: string, parse: (value: unknown) => T): T | null {
  const directory = mkdtempSync(join(tmpdir(), 'ci-brief-'));
  try {
    const download = spawnSync('gh', ['run', 'download', run, '--repo', `https://github.com/${repository}`,
      '--name', name, '--dir', directory],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
    if (download.error || download.status !== 0) return null;
    const path = join(directory, file);
    if (statSync(path).size > bytesPerMebibyte) return null;
    return parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) { rethrowGithubRateLimit(error); return null; } finally { rmSync(directory, { recursive: true, force: true }); }
}

export function ciActionableBrief(evidence: ReturnType<typeof ciSnapshot>, next: ReturnType<typeof ciNext>, read = readCheckArtifact): CheckBrief {
  const identity = briefIdentity(evidence);
  const applicable = ['success', 'failure', 'cancelled', 'pending'].includes(evidence.status);
  // Old workflows/fixtures lacking native steps have no structured report contract.
  const report = applicable && evidence.status !== 'pending' && evidence.jobs.some(job => job.steps !== undefined) ? read(evidence.repository!, identity) : null;
  const fallback = fallbackReport(evidence, next, identity, applicable);
  const brief = checkBrief(report ?? fallback);
  if (evidence.status === 'failure' && brief.failed_stage === null) {
    brief.failed_stage = checkBrief(fallback).failed_stage;
    brief.diagnostic = 'Diagnostic unavailable';
  }
  const tail = !report && brief.failed_stage ? failedStepTail(evidence) : null;
  if (tail) brief.diagnostic = tail;
  brief.sha = evidence.candidate_sha;
  brief.status = briefStatus(evidence, report, brief);
  brief.next = evidence.status === 'failure' && report && brief.failed_stage ? `Address ${brief.failed_stage}. ${next.next}` : next.next;
  if (!report) brief.diagnostic = `Structured report unavailable; ${brief.diagnostic}. Observation: ${evidence.reason}`;
  return brief;
}

function briefIdentity(evidence: ReturnType<typeof ciSnapshot>) {
  return { sha: evidence.tested_sha ?? evidence.candidate_sha, run: String(evidence.run?.id ?? 'unavailable'), attempt: String(evidence.run?.run_attempt ?? 'unavailable') };
}

function fallbackReport(evidence: ReturnType<typeof ciSnapshot>, next: ReturnType<typeof ciNext>, identity: ReturnType<typeof briefIdentity>, applicable: boolean): CheckResult {
  return { version: 1, expected_stages: [], ...identity, ref: evidence.run?.head_branch ?? next.ref, pr: evidence.pr,
    links: evidence.run ? [evidence.run.html_url, ...evidence.jobs.map(job => job.html_url)] : [],
    stages: applicable ? evidence.jobs.flatMap(job => (job.steps?.length ? job.steps : [{ name: job.name, status: job.status, conclusion: job.conclusion }]).map(step => ({ name: step.name,
      status: step.conclusion === 'failure' ? 'failed' as const : 'unknown' as const, duration_ms: null, diagnostic: null, metrics: {} }))) : [] };
}

function briefStatus(evidence: ReturnType<typeof ciSnapshot>, report: CheckResult | null, brief: CheckBrief): CheckBrief['status'] {
  switch (evidence.status) {
    case 'pending': return 'pending';
    case 'failure':
    case 'cancelled': return 'failure';
    case 'success': return report ? brief.status : 'success';
    case 'no-run':
    case 'stale':
    case 'unavailable': return 'unknown';
  }
}
