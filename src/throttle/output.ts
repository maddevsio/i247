import type { ThrottleStatus } from '../config/throttle-schema.js';

export function throttleLines(status: ThrottleStatus | undefined): string[] {
  if (!status) return [];
  const reasons = status.reasons.map(reason => {
    const enforcement = reason.visibilityOnly ? 'visibility-only' : 'throttled';
    const mode = reason.strategy === 'notify' || reason.strategy === 'reset' ? 'notice' : enforcement;
    const cap = reason.cap === null ? '' : ` (implementers <= ${reason.cap})`;
    return `${mode}: ${reason.bucket} ${reason.remaining ?? 'unknown'}% < ${reason.below}% (${reason.freshness}), ${reason.strategy}${reason.strategy === 'reset' ? ` planned; banked resets ${reason.bankedResets ?? 'unknown'}; authorized capacity.reset actor: capacity-reset --provider ${reason.bucket.split('/')[0]}` : ''}${cap}${reason.affectedRoles ? `; roles: ${reason.affectedRoles.join(', ') || 'none'}` : ''}, until ${reason.reset ?? 'unknown'}${reason.visibilityOnly && !reason.selectedRemedy ? '; spendCredits=true, no provider throttle' : ''}`;
  });
  for (const reason of status.reasons) {
    const creditHint = reason.selectedRemedy === 'credits' ? '; continue configured profile; no operator action' : '';
    if (reason.selectedRemedy) reasons.push(`remedy: ${reason.bucket} selected ${reason.selectedRemedy}${reason.freshness === 'last_known' ? ' (last known; availability unresolved; no new spending authorized)' : creditHint}${(reason.skippedRemedies ?? []).map(skip => `; skipped ${skip}`).join('')}`);
  }
  const mode = status.mode === 'normal' ? 'normal (not throttled)' : status.mode;
  const lines = [`throttle: ${mode}`, ...reasons, ...(status.resetOperations ?? []).map(item => `reset operation: ${item.provider} ${item.outcome}`)];
  if (status.unknown.length) lines.push(`throttle quota unknown: ${status.unknown.join(', ')}`);
  return lines;
}
