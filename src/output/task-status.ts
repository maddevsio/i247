import type { projectTaskStatus } from '../task-status.js';
import { taskBrief } from '../task-brief.js';
import { text } from './text.js';
export function renderTask(status: ReturnType<typeof projectTaskStatus>, context: { project: string; config: string }): string {
  const brief = JSON.parse(taskBrief(status, context));
  return text(`#${status.issue} ${status.nativeState} · owner ${status.owner}`, {
    cycle: status.cycle, version: status.bodyVersion, phase: status.phase, reason: status.reason,
    revision: brief.revision, wait: status.execution?.wait, trigger: status.trigger,
    decisions: status.decisions.map(d => ({ scope: d.scope, purpose: d.purpose, verdict: d.decision?.verdict ?? 'unknown', reason: d.decision?.reason })),
    advisory: Object.entries(status.advisory).map(([kind, a]) => `${kind}: ${a.state} (${a.reason})`), publication: status.publication,
  }, brief.next);
}
