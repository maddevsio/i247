import { median } from './timing-summary.js';
import { millisecondsPerSecond } from '../model/time-units.js';
import type { BodyState } from '../publication/github-body.js';
import type { DeliveryStep } from '../delivery/delivery-step-log.js';

export type Delivered = { state: BodyState; issue: number; pr: number; sha: string; mergedAt: string; mergeCommit?: string };

export function maxValue(values: number[]) {
  return values.length ? Math.max(...values) : null;
}

function decidedAt(row: Delivered) {
  const decisions = row.state.decisions.filter(decision => decision.pr === row.pr && decision.sha === row.sha && decision.revokedAt === null && decision.verdict === 'passed').map(decision => decision.at).sort();
  return decisions.at(-1) ?? null;
}

function elapsed(from: string | null, to: string | null) {
  return from !== null && to !== null && Date.parse(from) <= Date.parse(to) ? [Date.parse(to) - Date.parse(from)] : [];
}

function timing(row: Delivered, steps: DeliveryStep[]) {
  const exact = steps.filter(step => step.attempt && step.issue === row.issue && step.pr === row.pr && step.sha === row.sha);
  const merge = exact.findLast(step => step.step === 'merged' && step.mergeCommit && step.mergeCommit === row.mergeCommit);
  const attempt = merge ? exact.filter(step => step.attempt === merge.attempt && step.scope === merge.scope) : [];
  const start = attempt.find(step => step.step === 'start');
  const green = merge?.ciApplicable ? attempt.find(step => step.step === 'candidate-green' && step.base === merge.base && step.tested) : undefined;
  const decided = decidedAt(row);
  const mergedAt = Date.parse(row.mergedAt);
  // GitHub's whole-second timestamp leaves the millisecond unknown. The local
  // confirmation can narrow that interval but cannot replace the merge time.
  const precision = row.mergedAt.includes('.') ? 0 : millisecondsPerSecond - 1;
  const latest = Math.min(mergedAt + precision, Date.parse(merge?.at ?? row.mergedAt));
  const greenAt = green ? Date.parse(green.at) : NaN;
  return {
    decidedToMerged: elapsed(decided, row.mergedAt),
    decidedToStart: elapsed(decided, start && Date.parse(start.at) <= latest ? start.at : null),
    greenToMerged: greenAt <= latest ? [Math.max(0, mergedAt - greenAt)] : [],
    single: merge?.scope === 'single',
  };
}

export function deliveryWasteTiming(delivered: Delivered[], steps: DeliveryStep[]) {
  const timings = delivered.map(row => timing(row, steps));
  const lags = timings.flatMap(row => row.decidedToMerged);
  const starts = timings.flatMap(row => row.decidedToStart);
  const greens = timings.flatMap(row => row.greenToMerged);
  return {
    medianDecidedToMergedMs: median(lags), maxDecidedToMergedMs: maxValue(lags), decidedToMergedSamples: lags.length,
    medianDecidedToStartMs: median(starts), maxDecidedToStartMs: maxValue(starts), decidedToStartSamples: starts.length,
    medianCandidateGreenToMergedMs: median(greens), maxCandidateGreenToMergedMs: maxValue(greens), candidateGreenToMergedSamples: greens.length,
    knownSingleDeliveries: timings.filter(row => row.single).length,
  };
}
