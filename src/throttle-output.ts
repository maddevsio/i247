import type { ThrottleStatus } from './throttle-schema.js';

export function throttleLines(status: ThrottleStatus | undefined): string[] {
  if (!status) return [];
  const reasons = status.reasons.map(reason => {
    const mode = reason.visibilityOnly ? 'visibility-only' : 'throttled';
    const cap = reason.cap === null ? '' : ` (implementers <= ${reason.cap})`;
    return `${mode}: ${reason.bucket} ${reason.remaining ?? 'unknown'}% < ${reason.below}% (${reason.freshness}), ${reason.strategy}${cap}, until ${reason.reset ?? 'unknown'}${reason.visibilityOnly ? '; spendCredits=true, no provider throttle' : ''}`;
  });
  const mode = status.mode === 'normal' ? 'normal (not throttled)' : status.mode;
  const lines = [`throttle: ${mode}`, ...reasons];
  if (status.unknown.length) lines.push(`throttle quota unknown: ${status.unknown.join(', ')}`);
  return lines;
}
