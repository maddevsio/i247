import type { projectTaskStatus } from './task-status.js';

type Status = Pick<ReturnType<typeof projectTaskStatus>, 'issue' | 'bodyVersion' | 'cycle' | 'nativeState' | 'phase' | 'owner' | 'reason' | 'next' | 'trigger' | 'url' | 'sourceRefs' | 'execution' | 'progress' | 'decisions' | 'advisory' | 'reported'>;

/** Select current facts without inlining history; the text renderer owns display limits. */
export function taskBrief(status: Status, context: { project: string; config: string }) {
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  const execution = status.execution;
  const progress = execution?.progress ?? null;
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
    reported: status.reported,
    nextCommand: null,
    advisory: status.advisory,
    progress,
    ...executionTiming(execution),
    revision: status.progress?.revision ?? null,
    decisions: status.decisions.map(item => ({ scope: item.scope, purpose: item.purpose, verdict: item.decision?.verdict ?? 'unknown',
      reason: item.decision?.reason ?? null, evidence: item.decision?.evidence ?? [] })),
    links: [...new Set([status.url, ...status.sourceRefs, ...(status.progress?.refs ?? [])])],
    fullCommand: `i247 task-status --issue ${status.issue} --format json --project ${quote(context.project)} --config ${quote(context.config)}`,
  };
  return brief;
}

function executionTiming(execution: Status['execution']) {
  return {
    startedAt: execution?.startedAt ?? null,
    progressedAt: execution?.progressedAt ?? null,
    checkpointDue: execution?.checkpointDue ?? null,
  };
}
