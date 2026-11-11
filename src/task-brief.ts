import type { projectTaskStatus } from './task-status.js';

type Status = Pick<ReturnType<typeof projectTaskStatus>, 'issue' | 'bodyVersion' | 'cycle' | 'nativeState' | 'phase' | 'owner' | 'reason' | 'next' | 'trigger' | 'url' | 'sourceRefs' | 'execution' | 'progress' | 'decisions' | 'advisory'>;

/** Produce a bounded current-facts view; fail closed rather than discard blockers or verdicts. */
export function taskBrief(status: Status, context: { project: string; config: string }): string {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const execution = status.execution;
  const progress = execution?.progress ?? null;
  const characters = progress === null ? [] : Array.from(progress);
  const brief = {
    issue: status.issue,
    version: status.bodyVersion,
    cycle: status.cycle,
    state: status.nativeState,
    phase: status.phase,
    owner: status.owner,
    reason: status.reason,
    wait: execution?.wait ?? null,
    next: status.next,
    ownerNext: execution?.next ?? null,
    trigger: status.trigger,
    nextCommand: null,
    advisory: status.advisory,
    progress: progress === null ? null : characters.length > 256 ? `${characters.slice(0, 256).join('')}…` : progress,
    startedAt: execution?.startedAt ?? null,
    progressedAt: execution?.progressedAt ?? null,
    checkpointDue: execution?.checkpointDue ?? null,
    revision: status.progress?.revision ?? null,
    decisions: status.decisions.map(item => ({ scope: item.scope, purpose: item.purpose, verdict: item.decision?.verdict ?? 'unknown',
      reason: item.decision?.reason ?? null, evidence: item.decision?.evidence ?? [] })),
    links: [...new Set([status.url, ...status.sourceRefs, ...(status.progress?.refs ?? [])])],
    fullCommand: `make task-status ISSUE=${status.issue} FORMAT=json PROJECT=${quote(context.project)} CONFIG=${quote(context.config)}`,
  };
  const output = `${JSON.stringify(brief)}\n`;
  if (Buffer.byteLength(output, 'utf8') > 6 * 1024) {
    throw new Error(`Task brief exceeds 6 KiB without dropping essential facts; use ${brief.fullCommand}`);
  }
  return output;
}
