import { durationBrief } from './duration-brief.js';

/** Measured durations only; missing observations remain unknown. */
export function median(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length ? (ordered[middle] + ordered[Math.floor((ordered.length - 1) / 2)]) / 2 : null;
}

export function timingBrief(id: string, data: Record<string, unknown>): string | null {
  if (id === 'coordinator-turn-rate') return typeof data.turnsPerHour === 'number' ? `${data.turnsPerHour} turns/h${data.window === 'lifetime' ? ' (lifetime)' : ''}` : `unknown turns/h (${data.reason})`;
  const duration = (key: string) => typeof data[key] === 'number' ? durationBrief(data[key]) : 'unknown';
  if (id === 'lead-time') return `start→ready median ${duration('medianStartToReadyMs')}, max ${duration('maxStartToReadyMs')}; ready→delivered median ${duration('medianReadyToDeliveredMs')}, max ${duration('maxReadyToDeliveredMs')}; total median ${duration('medianLeadTimeMs')}, max ${duration('maxLeadTimeMs')}`;
  if (id === 'ci-times') return `steps median ${duration('medianStepMs')}, max ${duration('maxStepMs')}; slowest tests median ${duration('medianTestMs')}, max ${duration('maxTestMs')}`;
  return null;
}
