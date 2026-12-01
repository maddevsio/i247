import { createHash } from 'node:crypto';
import { z } from 'zod';
import { decisionCommentBody } from '../cli/verb-publication.js';
import { githubNotFound } from '../github/github-native.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { github } from '../pr/pr-observation.js';
import type { WorkflowAssignment, WorkflowCandidate, WorkflowDecision, WorkflowDecisionRevision } from '../runtime/management-state.js';

type Purpose = WorkflowDecision['purpose'];
export class WorkflowDecisionEvidenceError extends VerbRefusal {}

const commentSchema = z.object({ html_url: z.url(), body: z.string(), created_at: z.iso.datetime(), user: z.object({ login: z.string() }) });

export function decisionRequest(assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, retry = false, revision?: WorkflowDecisionRevision) {
  const identity = [assignment.run, purpose, candidate.head];
  if (revision) identity.push(revision.base, revision.tested);
  if (retry) identity.push('retry', candidate.repository, String(candidate.pr));
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

export function decisionNotes(notes: string, revision: WorkflowDecisionRevision) {
  return `${notes}\n\nCI base SHA: \`${revision.base}\`\n\nCI tested SHA: \`${revision.tested}\``;
}

export function verifyWorkflowDecisionComment(assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: Purpose, receipt: {
  publication: string; notes: string; verdict: string; retry: boolean; revision?: WorkflowDecisionRevision; marker: string; writer: string; originRun?: string;
}) {
  const url = new URL(receipt.publication);
  const id = /^#issuecomment-([1-9]\d*)$/.exec(url.hash)?.[1];
  if (url.origin !== 'https://github.com' || url.pathname.toLowerCase() !== `/${candidate.repository}/pull/${candidate.pr}`.toLowerCase() || !id) {
    throw new WorkflowDecisionEvidenceError(`Published ${purpose} link does not belong to the candidate PR.`);
  }
  let response: unknown;
  try {
    response = github(`repos/${candidate.repository}/issues/comments/${id}`);
  } catch (error) {
    if (githubNotFound(error)) throw new WorkflowDecisionEvidenceError(`Published ${purpose} comment is missing. Recheck the current decision evidence.`);
    throw error;
  }
  const observed = commentSchema.parse(response);
  const notes = receipt.revision ? decisionNotes(receipt.notes, receipt.revision) : receipt.notes;
  const recordedAssignment = { ...assignment, run: receipt.originRun ?? assignment.run };
  const expected = decisionCommentBody(candidate.head, receipt.verdict, notes, decisionRequest(recordedAssignment, candidate, purpose, receipt.retry, receipt.revision), receipt.marker);
  if (observed.html_url !== receipt.publication || observed.user.login !== receipt.writer || observed.body !== expected) {
    throw new WorkflowDecisionEvidenceError(`Published ${purpose} no longer matches the recorded decision.`);
  }
  return observed;
}
