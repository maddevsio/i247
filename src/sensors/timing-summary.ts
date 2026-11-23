import { millisecondsPerSecond } from '../model/time-units.js';
import { durationBrief } from './duration-brief.js';

const middlePairSize = 2;
const slowestFileCount = 3;

/** Measured durations only; missing observations remain unknown. */
export function median(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / middlePairSize);
  return ordered.length ? (ordered[middle] + ordered[Math.floor((ordered.length - 1) / middlePairSize)]) / middlePairSize : null;
}

export function timingBrief(id: string, data: Record<string, unknown>): string | null {
  if (id === 'coordinator-turn-rate') return typeof data.turnsPerHour === 'number' ? `${data.turnsPerHour} turns/h${data.window === 'lifetime' ? ' (lifetime)' : ''}` : `unknown turns/h (${data.reason})`;
  if (id === 'message-load') return messageLoadBrief(data);
  const duration = (key: string) => typeof data[key] === 'number' ? durationBrief(data[key]) : 'unknown';
  if (id === 'lead-time') return `start→ready median ${duration('medianStartToReadyMs')}, max ${duration('maxStartToReadyMs')}; ready→delivered median ${duration('medianReadyToDeliveredMs')}, max ${duration('maxReadyToDeliveredMs')}; total median ${duration('medianLeadTimeMs')}, max ${duration('maxLeadTimeMs')}`;
  if (id === 'ci-times') return ciTimesBrief(data);
  if (id === 'delivery-waste') return `runs/delivery ${data.runsPerDelivery ?? 'unknown'}; base-move reruns ${data.baseMoveReruns ?? 'unknown'}; decided→merged median ${duration('medianDecidedToMergedMs')}, max ${duration('maxDecidedToMergedMs')}; decided→start median ${duration('medianDecidedToStartMs')}, max ${duration('maxDecidedToStartMs')}; green→merged median ${duration('medianCandidateGreenToMergedMs')}, max ${duration('maxCandidateGreenToMergedMs')}; batch median ${data.medianBatchSize ?? 'unknown'}, max ${data.maxBatchSize ?? 'unknown'}`;
  return null;
}

function messageLoadBrief(data: Record<string, unknown>) {
  const byIntent = data.byIntent && typeof data.byIntent === 'object'
    ? Object.entries(data.byIntent as Record<string, number>).map(([intent, count]) => `${intent} ${count}`).join(', ')
    : 'unknown';
  const perHour = typeof data.perHour === 'number' ? `${data.perHour}/h` : 'unknown/h';
  return `inbound ${data.inbound ?? 'unknown'} (${perHour}); no-intent ${data.noIntent ?? 'unknown'}; ${byIntent}; duplicate fyi ${data.duplicateFyi ?? 'unknown'}`;
}

function ciTimesBrief(data: Record<string, unknown>) {
  const seconds = (value: unknown) => typeof value === 'number' ? `${Math.round(value / millisecondsPerSecond)}s` : 'unknown';
  const profile = (label: string, value: unknown) => {
    if (!value) return `${label}: unknown`;
    const row = value as Record<string, unknown>;
    const steps = row.topSteps as { name: string; durationMs: number }[];
    const files = row.slowestTests as { file: string; duration_ms: number }[] | null;
    return `${label}: steps median ${seconds(row.medianStepMs)}, max ${seconds(row.maxStepMs)}; top steps ${steps.map(step => `${step.name} ${seconds(step.durationMs)}`).join(', ') || 'unknown'}; top files ${files?.slice(0, slowestFileCount).map(file => `${file.file} ${seconds(file.duration_ms)}`).join(', ') || 'unknown'}`;
  };
  return `${profile('candidate', data.candidate)}; ${profile('main', data.main)}`;
}
