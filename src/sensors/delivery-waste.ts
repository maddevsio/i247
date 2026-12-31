import { issueInCooperativeScope } from '../task/cooperative-ownership.js';
import { deliveryReceipt } from '../delivery/receipt-observation.js';
import { abbreviateCommitSha } from '../model/git-identity.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { millisecondsPerDay } from '../model/time-units.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { githubPages } from '../pr/observation.js';
import { ciCollection } from '../ci/collection.js';
import { ciRunsSchema, type CiRun } from '../ci/evidence.js';
import { leadTimeFacts } from './lead-time-facts.js';
import { median } from './timing-summary.js';
import { deliverySteps } from '../delivery/step-log.js';
import { deliveryWasteTiming, maxValue, type Delivered } from './delivery-waste-timing.js';

const issueSchema = z.object({ number: githubNumberSchema, html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() });
const batchSchema = z.object({ candidate: commitShaSchema, run: z.url(), position: z.int().positive() });
type Candidate = { run: number; pr: number; head: string; base: string; at: string; attempts: number };

/** Windowed retained receipts plus observed runs; incomplete collections stay unknown. */
export function deliveryWaste(config: FactoryConfig) {
  const project = config, source = project.githubReadiness?.ciSource;
  const until = new Date().toISOString();
  const since = new Date(Date.parse(until) - (project.sensors?.['delivery-waste']?.windowDays ?? 1) * millisecondsPerDay).toISOString();
  const unknown = { since, until, runsPerDelivery: null, baseMoveReruns: null, medianDecidedToMergedMs: null, maxDecidedToMergedMs: null,
    medianDecidedToStartMs: null, maxDecidedToStartMs: null, medianCandidateGreenToMergedMs: null, maxCandidateGreenToMergedMs: null,
    medianBatchSize: null, maxBatchSize: null, batchScope: 'unknown', knownBatchScopeDeliveries: null,
    decidedToMergedSamples: null, decidedToStartSamples: null, candidateGreenToMergedSamples: null };
  if (!source) return { ...unknown, reason: 'CI source not configured.' };
  const root = `repos/${source.repository}`;
  const issues = githubPages(`${root}/issues?state=all&since=${since}`, issueSchema);
  const settings = { taskSections: project.githubReadiness!.taskSections, installation: config };
  const states = issues.filter(issue => !issue.pull_request && issueInCooperativeScope(project.policy, source.repository, issue.number)).flatMap(issue => {
    const state = issueProtocolState(settings, issue);
    const receipt = deliveryReceipt(state);
    return state && receipt ? [{ state, receipt, issue: issue.number }] : [];
  });
  const facts = leadTimeFacts(source.repository, states.map(({ receipt }) => receipt));
  const delivered = states.flatMap(({ state, receipt, issue }, index) => {
    const pull = facts[`pr${index}`];
    const mergedAt = pull?.mergedAt;
    return mergedAt && mergedAt >= since && mergedAt < until ? [{ state, ...receipt, issue, mergedAt, mergeCommit: pull.mergeCommit?.oid }] : [];
  });
  const runs = ciCollection(`${root}/actions/workflows/${encodeURIComponent(source.workflow)}/runs?event=workflow_dispatch&created=${encodeURIComponent(`${since}..${until}`)}&per_page=100`, 'workflow_runs', ciRunsSchema);
  if (!runs) return { ...unknown, reason: 'Run collection incomplete.' };
  const candidates = runs.flatMap(run => candidate(run, delivered));
  const { batches, knownBatchDeliveries } = batchReceipts(delivered);
  const batchRuns = runs.filter(run => batches.has(run.head_sha) && run.head_branch === `i247/batch/${run.head_sha}`);
  const runCount = candidates.reduce((sum, row) => sum + row.attempts, 0) + batchRuns.reduce((sum, run) => sum + run.run_attempt, 0);
  const { knownSingleDeliveries, ...timing } = deliveryWasteTiming(delivered, deliverySteps(config));
  const sizes = [...batches.values()].map(positions => Math.max(...positions));
  let batchScope = 'unknown';
  if (sizes.length) batchScope = 'batch';
  else if (delivered.length > 0 && knownSingleDeliveries === delivered.length) batchScope = 'not-applicable';
  return { since, until, deliveredPrs: delivered.length, candidateRuns: runCount,
    runsPerDelivery: delivered.length ? runCount / delivered.length : null,
    baseMoveReruns: baseMoves(candidates), ...timing,
    medianBatchSize: median(sizes), maxBatchSize: maxValue(sizes),
    batchScope,
    knownBatchScopeDeliveries: knownSingleDeliveries + knownBatchDeliveries,
    reason: 'Runs within window associated with delivered PRs; base moves count changed bases for an unchanged head. Candidate identities use workflow title SHA prefixes; batch size is observed delivered position; gap metrics use the confirmed delivery attempt and GitHub merge time.',
  };
}

function batchReceipts(delivered: Delivered[]) {
  const batches = new Map<string, number[]>();
  let knownBatchDeliveries = 0;
  for (const row of delivered) {
    const verification = row.state.deliveryVerification;
    if (verification?.pr !== row.pr || verification.head !== row.sha || verification.mergeCommit !== row.mergeCommit) continue;
    if (verification.status !== 'matched') continue;
    const parsed = batchSchema.safeParse(verification.batch);
    if (!parsed.success) continue;
    const { candidate, position } = parsed.data;
    const members = batches.get(candidate) ?? [];
    members.push(position);
    batches.set(candidate, members);
    knownBatchDeliveries++;
  }
  return { batches, knownBatchDeliveries };
}

function candidate(run: CiRun, delivered: Delivered[]): Candidate[] {
  const match = /^PR #([1-9][0-9]*) · merge [a-f0-9]{7,40} · head ([a-f0-9]{7,40}) · base ([a-f0-9]{7,40}) · Checks$/.exec(run.display_title ?? '');
  if (!match) return [];
  const row = delivered.find(row => row.pr === Number(match[1]) && run.created_at <= row.mergedAt);
  return row ? [{ run: run.id, pr: row.pr, head: abbreviateCommitSha(match[2]), base: abbreviateCommitSha(match[3]), at: run.created_at, attempts: run.run_attempt }] : [];
}

function baseMoves(candidates: Candidate[]) {
  const previous = new Map<string, string>();
  let changes = 0;
  for (const row of candidates.sort((a, b) => a.at.localeCompare(b.at) || a.run - b.run)) {
    const key = `${row.pr}:${row.head}`;
    if (previous.has(key) && previous.get(key) !== row.base) changes++;
    previous.set(key, row.base);
  }
  return changes;
}
