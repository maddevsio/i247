import { acceptanceCriteria, conciseProse } from '../pr/pr-body-input.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { ciSnapshot } from '../ci/ci.js';
import { defaultPrProseLimits } from '../config/pr-prose-limits.js';
import type { PublicationObservations } from '../pr/pr-status.js';

import type { OwnedVerbInput } from './task-verb-input.js';
import type { ReceiptContext } from './task-verb-receipt.js';
import { taskHeadings } from './task-headings.js';

function resultOperation(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'task-impl' }>, observations: PublicationObservations) {
  const { config, pull, assignment, common, settings } = context;
  const summary = conciseProse(input.summary, settings.prBody?.summaryLimit ?? defaultPrProseLimits.summaryLimit, 'Summary');
  const notes = conciseProse(input.notes ?? '', settings.prBody?.notesLimit ?? defaultPrProseLimits.notesLimit, 'Notes');
  const criteria = acceptanceCriteria(context.state!.requirements.snapshot, settings.taskSections);
  if (input.acEvidence?.some(row => !criteria.includes(row.id))) throw new VerbRefusal(`AC evidence outside current issue acceptance criteria; expected task headings: ${taskHeadings(settings).sections.map(name => `## ${name}`).join(', ')}`);
  const ci = ciSnapshot(config, { project: input.projectId, sha: pull!.head.sha, pr: String(input.pr) });
  observations.ci.set(pull!.head.sha, ci);
  const evidence = [pull!.html_url, ...(ci.status === 'success' ? [ci.run!.html_url] : [])];
  return { ...common, action: 'progress', pr: input.pr, workCycle: assignment!.workCycle, progress: { sha: pull!.head.sha, reason: summary, ...(input.notes === undefined ? {} : { notes }), ...(input.acEvidence === undefined ? {} : { acEvidence: input.acEvidence }),
        next: settings.workflow ? `Follow workflow: ${settings.workflow.stages[settings.workflow.initial].transitions.map(edge => `${edge.to} (${settings.workflow!.stages[edge.to].roles.join(', ')}): ${edge.when}`).join('; ')}` : 'Independent review and acceptance of this candidate', trigger: 'Current candidate decision', evidence, slices: [],
        outcomes: settings.outcomes.filter(row => row.source === 'result' && assignment!.scope.includes(row.id)).map(row => ({ id: row.id, verdict: 'passed', summary: input.summary, evidence })) } };
}

export function workerOperation(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'task-start' | 'task-impl' | 'review' | 'decide' }>, observations: PublicationObservations) {
  const { common, assignment, issue, purpose, pull, policy } = context;
  if (input.command === 'task-start') {
  return { ...common, action: 'start', assignmentId: assignment!.id, workCycle: assignment!.workCycle,
        facts: { input: issue.html_url, output: 'Assigned scoped result', resources: [issue.html_url], checkpointDue: null, wait: null, next: 'Implement and publish task-impl' } };
  }
  if (input.command === 'task-impl') return resultOperation(context, input, observations);
  const scope = context.settings.outcomes.filter(row => assignment!.scope.includes(row.id) && (policy!.criterion ? row.id === policy!.criterion : row.source === (purpose === 'review' ? 'review' : 'decision'))).map(row => row.id);
  if (!scope.length) throw new VerbRefusal(`Decision recorded no current-cycle ${purpose} criterion; release and reassign the decision scope`);
  return { ...common, action: 'record', assignmentId: assignment!.id, purpose: purpose!, pr: input.pr, sha: pull!.head.sha,
        workCycle: assignment!.workCycle, scope, verdict: input.verdict === policy!.verdicts.positive ? 'passed' : 'failed', evidence: [pull!.html_url], reason: input.notes.trim().slice(0, 500) };
}

