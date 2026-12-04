import type { PrObservation, ReadinessConfig } from './pr-observation.js';
import { acceptanceCriteria } from './pr-body-input.js';

export function bodyProse(body: string) {
  const section = (name: string) => body.match(new RegExp('^## ' + name + '\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))', 'm'))?.[1].trim();
  const summary = (section('Summary') ?? body.split(/<!--|^## /m)[0].trim()).replace(/^Closes #\d+\s*$/gm, '').trim();
  return { summary, notes: section('Notes') ?? '' };
}

export function bodyFacts(config: ReadinessConfig, facts: PrObservation, outcomes: { requiredForDelivery: boolean; verdict: string; refs: string[] }[] = []) {
  const required = outcomes.filter(row => row.requiredForDelivery);
  const passed = required.length > 0 && required.every(row => row.verdict === 'passed');
  const state = facts.metadata;
  const progress = currentProgress(facts);
  const published = progress && state?.requests.some(item => item.id === progress.operationId && item.command?.exit === 0);
  const prose = progress && !published ? { summary: progress.reason, notes: progress.notes ?? '' } : bodyProse(facts.pull.body ?? '');
  const criteria = acceptanceCriteria(state?.requirements.snapshot ?? '', config.taskSections);
  return { ...prose, issue: config.issue, acRows: criteria.map(id => {
    const evidence = progress?.acEvidence?.find(row => row.id === id);
    if (evidence?.status === 'in-progress' && evidence.remaining.startsWith('[gates]') && passed) return { id, status: 'verified' as const, evidence: [...new Set([...evidence.evidence, ...required.flatMap(row => row.refs)])], remaining: '' };
    return { id, status: evidence?.status ?? 'in-progress', evidence: evidence?.evidence ?? [],
      remaining: evidence?.remaining ?? 'Implementer: publish current evidence' };
  }) };
}

function currentProgress(facts: PrObservation) {
  const state = facts.metadata;
  const progress = state?.progress;
  return progress && state!.assignment?.active && progress.sha === facts.pull.head.sha
    && progress.assignmentId === state.assignment.id && progress.role === state.assignment.role && progress.sessionId === state.assignment.sessionId
    && progress.requirementsHash === state.requirements.hash && progress.workCycle === state.assignment.workCycle ? progress : null;
}
