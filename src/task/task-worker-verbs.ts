import { ciSnapshot } from '../ci/ci.js';
import type { PublicationObservations } from '../pr/pr-status.js';

import type { OwnedVerbInput } from './task-verb-input.js';
import type { ReceiptContext } from './task-verb-receipt.js';

function resultOperation(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'task-result' }>, observations: PublicationObservations) {
  const { config, pull, assignment, common, settings } = context;
  const ci = ciSnapshot(config, { project: input.projectId, sha: pull!.head.sha, pr: String(input.pr) });
  observations.ci.set(pull!.head.sha, ci);
  const evidence = [pull!.html_url, ...(ci.status === 'success' ? [ci.run!.html_url] : [])];
  return { ...common, action: 'progress', pr: input.pr, workCycle: assignment!.workCycle, progress: { sha: pull!.head.sha, reason: input.summary,
        next: 'Independent review and acceptance of this candidate', trigger: 'Current candidate decision', evidence, slices: [],
        outcomes: settings.outcomes.filter(row => row.source === 'result' && assignment!.scope.includes(row.id)).map(row => ({ id: row.id, verdict: 'passed', summary: input.summary, evidence })) } };
}

export function workerOperation(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'task-start' | 'task-result' | 'review' | 'decide' }>, observations: PublicationObservations) {
  const { common, assignment, issue, purpose, pull, policy } = context;
  if (input.command === 'task-start') {
  return { ...common, action: 'start', assignmentId: assignment!.id, workCycle: assignment!.workCycle,
        facts: { input: issue.html_url, output: 'Assigned scoped result', resources: [issue.html_url], checkpointDue: null, wait: null, next: 'Implement and publish task-result' } };
  }
  if (input.command === 'task-result') return resultOperation(context, input, observations);
  return { ...common, action: 'record', assignmentId: assignment!.id, purpose: purpose!, pr: input.pr, sha: pull!.head.sha,
        workCycle: assignment!.workCycle, scope: assignment!.scope, verdict: input.verdict === policy!.verdicts.positive ? 'passed' : 'failed', evidence: [pull!.html_url], reason: input.notes.trim().slice(0, 500) };
}

