import type { PrObservation, ReadinessConfig } from './pr-observation.js';
import { acceptanceCriteria, conciseProse } from './pr-body-input.js';

export function bodyProse(body: string, limits?: ReadinessConfig['prBody']) {
  const section = (name: string) => body.match(new RegExp('^## ' + name + '\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))', 'm'))?.[1].trim();
  const summary = (section('Summary') ?? body.split(/<!--|^## /m)[0].trim()).replace(/^Closes #\d+\s*$/gm, '').trim();
  return { summary: conciseProse(summary, limits?.summaryLimit ?? 600, 'Summary'),
    notes: conciseProse(section('Notes') ?? '', limits?.notesLimit ?? 400, 'Notes') };
}

export function bodyFacts(config: ReadinessConfig, facts: PrObservation) {
  const state = facts.metadata;
  const progress = currentProgress(facts);
  const prose = progress ? { summary: progress.reason, notes: progress.notes ?? '' } : bodyProse(facts.pull.body ?? '', config.prBody);
  const criteria = acceptanceCriteria(state?.requirements.snapshot ?? '');
  return { ...prose, issue: config.issue, acRows: criteria.map(id => {
    const evidence = progress?.acEvidence?.find(row => row.id === id);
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
