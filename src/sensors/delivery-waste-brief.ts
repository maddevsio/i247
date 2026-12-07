import { durationBrief } from './duration-brief.js';
import english from '../locales/en.json' with { type: 'json' };

export function deliveryWasteBrief(data: Record<string, unknown>) {
  const copy = english.deliveryTiming;
  const unknown = 'unknown';
  const metric = (value: unknown, format: (value: number) => string) => typeof value === 'number' ? format(value) : unknown;
  const coverage = (count: unknown) => typeof count === 'number' && typeof data.deliveredPrs === 'number' ? ` (${count}/${data.deliveredPrs})` : '';
  const line = (label: string, middle: unknown, max: unknown, samples: unknown, format: (value: number) => string) => {
    const count = coverage(samples);
    return typeof middle === 'number'
      ? `${label} ${copy.median} ${format(middle)}${count}, ${copy.max} ${metric(max, format)}`
      : `${label} ${unknown}${count}`;
  };
  const batch = data.batchScope === 'not-applicable' ? `${copy.batch} ${copy.notApplicable}`
    : line(copy.batch, data.medianBatchSize, data.maxBatchSize, data.knownBatchScopeDeliveries, String);
  return [
    line(copy.decidedToMerged, data.medianDecidedToMergedMs, data.maxDecidedToMergedMs, data.decidedToMergedSamples, durationBrief),
    line(copy.decidedToStart, data.medianDecidedToStartMs, data.maxDecidedToStartMs, data.decidedToStartSamples, durationBrief),
    line(copy.greenToMerged, data.medianCandidateGreenToMergedMs, data.maxCandidateGreenToMergedMs, data.candidateGreenToMergedSamples, durationBrief),
    batch,
  ].join('; ');
}
