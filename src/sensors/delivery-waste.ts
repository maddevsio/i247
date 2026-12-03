import { deliveryStorageRevision } from '../config/state/workflow-migrations.js';
import { abbreviateCommitSha } from '../model/git-identity.js';
import { millisecondsPerDay } from '../model/time-units.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { readBodyState, type BodyState } from '../publication/github-body.js';
import { githubPages } from '../pr/observation.js';
import { ciCollection } from '../ci/collection.js';
import { ciRunsSchema, type CiRun } from '../ci/evidence.js';
import { leadTimeFacts } from './lead-time-facts.js';
import { median } from './timing-summary.js';
import { selectedConfigSource } from '../config/source.js';
import { githubNumberSchema } from '../model/github-number.js';
import { completedDeliveries } from '../delivery/receipt-observation.js';
import { readManagement } from '../runtime/management-state.js';
import { deliverySteps, type DeliveryStep } from '../delivery/step-log.js';

const issueSchema = z.object({ id: z.number(), number: githubNumberSchema.optional(), html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() });
const batchSchema = z.object({ candidate: z.string(), run: z.string(), position: z.number() });
type Receipt = { pr: number; sha: string; state?: BodyState };
type Delivered = Receipt & { mergedAt: string };
type Candidate = { run: number; pr: number; head: string; base: string; at: string; attempts: number };

/** Windowed retained receipts plus observed runs; incomplete collections stay unknown. */
export function deliveryWaste(config: FactoryConfig) {
  const project = config, source = project.githubReadiness?.ciSource;
  const until = new Date().toISOString();
  const since = new Date(Date.parse(until) - (project.sensors?.['delivery-waste']?.windowDays ?? 1) * millisecondsPerDay).toISOString();
  const unknown = { since, until, runsPerDelivery: null, baseMoveReruns: null, medianDecidedToMergedMs: null, maxDecidedToMergedMs: null,
    medianDecidedToStartMs: null, maxDecidedToStartMs: null, medianCandidateGreenToMergedMs: null, maxCandidateGreenToMergedMs: null,
    medianBatchSize: null, maxBatchSize: null };
  if (!source) return { ...unknown, reason: 'CI source not configured.' };
  const root = `repos/${source.repository}`;
  const receipts = deliveryReceipts(config, source.repository, since);
  const facts = leadTimeFacts(source.repository, receipts);
  const delivered = receipts.flatMap((receipt, index) => {
    const mergedAt = facts[`pr${index}`]?.mergedAt;
    return mergedAt && mergedAt >= since && mergedAt < until ? [{ ...receipt, mergedAt }] : [];
  });
  const runs = ciCollection(`${root}/actions/workflows/${encodeURIComponent(source.workflow)}/runs?event=workflow_dispatch&created=${encodeURIComponent(`${since}..${until}`)}&per_page=100`, 'workflow_runs', ciRunsSchema);
  if (!runs) return { ...unknown, reason: 'Run collection incomplete.' };
  const candidates = runs.flatMap(run => candidate(run, delivered));
  const batches = new Map<string, number[]>();
  for (const row of delivered) {
    const parsed = batchSchema.safeParse(row.state?.deliveryVerification?.batch);
    if (!parsed.success) continue;
    const members = batches.get(parsed.data.candidate) ?? [];
    members.push(parsed.data.position);
    batches.set(parsed.data.candidate, members);
  }
  const batchRuns = runs.filter(run => batches.has(run.head_sha) && run.head_branch === `i247/batch/${run.head_sha}`);
  const runCount = candidates.reduce((sum, row) => sum + row.attempts, 0) + batchRuns.reduce((sum, run) => sum + run.run_attempt, 0);
  const lags = delivered.flatMap(decisionLag);
  const steps = deliverySteps(config);
  const startGaps = delivered.flatMap(row => gap(row, steps, 'start'));
  const greenGaps = delivered.flatMap(row => gap(row, steps, 'candidate-green'));
  const sizes = [...batches.values()].map(positions => Math.max(...positions));
  return { since, until, deliveredPrs: delivered.length, candidateRuns: runCount,
    runsPerDelivery: delivered.length ? runCount / delivered.length : null,
    baseMoveReruns: baseMoves(candidates), medianDecidedToMergedMs: median(lags), maxDecidedToMergedMs: maxValue(lags),
    medianDecidedToStartMs: median(startGaps), maxDecidedToStartMs: maxValue(startGaps),
    medianCandidateGreenToMergedMs: median(greenGaps), maxCandidateGreenToMergedMs: maxValue(greenGaps),
    medianBatchSize: median(sizes), maxBatchSize: maxValue(sizes),
    reason: 'Runs within window associated with delivered PRs; base moves count changed bases for an unchanged head. Candidate identities use workflow title SHA prefixes; batch size is observed delivered position; gap metrics use delivery steps and GitHub timestamps; missing receipts remain unknown.',
  };
}

function deliveryReceipts(config: FactoryConfig, repository: string, since: string): Receipt[] {
  const issues = githubPages(`repos/${repository}/issues?state=all&since=${since}`, issueSchema);
  const receipts = new Map<number, Receipt>();
  const tasks = issues.filter(issue => !issue.pull_request);
  for (const issue of tasks) {
    const state = readBodyState(issue.body ?? '', issue.html_url);
    if (state?.delivery) receipts.set(state.delivery.pr, { ...state.delivery, state });
  }
  const path = selectedConfigSource(config);
  if (!path || !config.workflow?.management) return [...receipts.values()];
  const deliveries = readManagement(config, path, (database, revision) => revision < deliveryStorageRevision
    ? [] : completedDeliveries(database, repository, tasks.map(issue => issue.number)), 1);
  for (const receipt of deliveries ?? []) {
    if (receipts.get(receipt.pr)?.sha !== receipt.sha) receipts.set(receipt.pr, receipt);
  }
  return [...receipts.values()];
}

function decidedAt(row: Delivered) {
  const decisions = (row.state?.decisions ?? []).filter(decision => decision.pr === row.pr && decision.sha === row.sha && decision.revokedAt === null && decision.verdict === 'passed').map(decision => decision.at).sort();
  return decisions.at(-1) ?? null;
}

function maxValue(values: number[]) {
  return values.length ? Math.max(...values) : null;
}

/** The latest step timestamp at or before the observed merge, for the same PR. */
function latestStep(steps: DeliveryStep[], pr: number, name: string, until: string) {
  const values = steps.filter(step => step.pr === pr && step.step === name && step.at <= until).map(step => Date.parse(step.at));
  return values.length ? Math.max(...values) : null;
}

function gap(row: Delivered, steps: DeliveryStep[], name: 'start' | 'candidate-green') {
  if (name === 'start') {
    const from = decidedAt(row), to = latestStep(steps, row.pr, name, row.mergedAt);
    return from !== null && to !== null && Date.parse(from) <= to ? [to - Date.parse(from)] : [];
  }
  const from = latestStep(steps, row.pr, name, row.mergedAt), to = Date.parse(row.mergedAt);
  return from !== null && from <= to ? [to - from] : [];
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

function decisionLag(row: Delivered) {
  const decided = decidedAt(row);
  return decided && decided <= row.mergedAt ? [Date.parse(row.mergedAt) - Date.parse(decided)] : [];
}
