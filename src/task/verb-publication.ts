import { appLogin } from '../github/accounting.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { alias as roleAlias } from '../bootstrap/message-alias.js';
import { releaseTaskCheckouts } from './checkout.js';
import { triageNotification } from './stalled.js';
import { z } from 'zod';
import { currentDecision } from '../publication/github-body.js';
import { finishGithubCommand, recordGithubDecision, updateGithubTask } from './github-update.js';
import { github, verifyBodyWriter } from '../pr/observation.js';
import { prStatus, type PublicationObservations } from '../pr/status.js';
import { publishReviewComment } from '../cli/verb-publication.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { assignmentHandoff } from './assignment-verbs.js';

const refusalExitCode = 2;

import type { OwnedVerbInput } from './verb-input.js';
import type { ReceiptContext } from './verb-receipt.js';

function retryComment(context: ReceiptContext, observations: PublicationObservations) {
  const { retained, decision, state, requestId, config, actor, input } = context;
  if (!(retained && decision && state?.requests.some(r => r.id === `comment-${requestId}` && r.publication?.status === 'pending'))) {
    return;
  }

  recordGithubDecision(config, actor, { projectId: input.projectId, issue: input.issue, requestId: `comment-${requestId}`, action: 'retry' });
  delete observations.issue;
  delete observations.candidate;
}

function linkDecision(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'review' | 'decide' }>, observations: PublicationObservations) {
  const { settings, endpoint, issue, policy, purpose, pull, requestId, config, actor, common } = context;
  const recorded = issueProtocolState(settings, { ...issue, ...(observations.issue ?? issueBodySchema.parse(github(endpoint))) });
  const coversPurpose = settings.outcomes.some(row => (policy!.criterion ? row.id === policy!.criterion : row.source === (purpose === 'review' ? 'review' : 'decision'))
    && currentDecision(recorded, purpose!, row.id, pull!.head.sha, policy!.roles)?.id === requestId);
  if (!coversPurpose) {
    throw new VerbRefusal(`Decision recorded no current-cycle ${purpose} criterion; release and reassign the decision scope`);
  }
  const linkId = `comment-${requestId}`;
  const linked = recorded?.requests.find(receipt => receipt.id === linkId);
  if (linked?.command?.exit === 0 && linked.command.githubWriter !== appLogin()) {
    return recordGithubDecision(config, actor, { projectId: input.projectId, issue: input.issue, requestId: linkId, action: 'retry' }, observations);
  }
  const reference = publishReviewComment(settings, input.pr, pull!.head.sha, input.verdict, input.notes, requestId, policy!.marker, observations);
  const latest = issueProtocolState(settings, { ...issue, ...(observations.issue ?? issueBodySchema.parse(github(endpoint))) })!;
  return recordGithubDecision(config, actor, latest.requests.some(r => r.id === linkId)
    ? { projectId: input.projectId, issue: input.issue, requestId: linkId, action: 'retry' }
    : { ...common, expectedVersion: latest.version, requestId: linkId, action: 'link-comment', decisionId: requestId, reference }, observations);

}

function completedVerb(context: ReceiptContext, result: ReturnType<typeof updateGithubTask> | ReturnType<typeof recordGithubDecision>, observations: PublicationObservations) {
  const { settings, requestId, input, endpoint, issue, state, coordinator, actor, assignment } = context;
  if (input.command === 'review' || input.command === 'decide') finishGithubCommand(settings, requestId, 0, observations, input.notes);
  const assignedState = input.command === 'task-assign' ? issueProtocolState(settings, { ...issue, ...issueBodySchema.parse(github(endpoint)) })! : state!;
  if (input.command === 'task-assign') {
    releaseTaskCheckouts(settings.repository, input.issue, assignedState);
    const alias = [assignedState.assignment, ...assignedState.decisionAssignments].find(a => a?.active && a.role === input.targetRole)!.owner;
    return { command: input.command, requestId, alias, result, ...assignmentHandoff(context.config, assignedState, input, alias) };
  }
  const alias = coordinator ? roleAlias(context.config, actor.role) : assignment!.owner;
  if (input.command === 'task-triage') return { command: input.command, requestId, alias, result, next: triageNotification(input.issue, issueProtocolState(settings, observations.issue!)!.triage!) };
  return { command: input.command, requestId, alias, result, next: (input.command === 'review' || input.command === 'decide') ? publishedDecisionNext(context, observations) : 'Read task-status for the current owner and next action' };
}

/** Select the following step from final published decisions, rather than an intermediate hint. */
function publishedDecisionNext(context: ReceiptContext, observations: PublicationObservations) {
  const candidate = observations.candidate!;
  const metadata = issueProtocolState(context.settings, observations.issue!);
  const current = prStatus(context.settings, { ...candidate, metadata }, observations.ci.get(candidate.pull.head.sha));
  return current.blockers[0]?.next ?? 'Delivery ready';
}

function finishRefusedVerb(context: ReceiptContext, error: unknown) {
  const { endpoint, issue, requestId, settings } = context;
  if (!(error instanceof VerbRefusal) || /^(Publication pending:|Canonical write failed or uncertain:|Issue event readback mismatch|Conflicting Issue event)/.test(error.message)) return;
  const latest = issueProtocolState(settings, { ...issue, ...issueBodySchema.parse(github(endpoint)) });
  for (const receipt of latest?.requests ?? []) {
    if ((receipt.id === requestId || receipt.id === `comment-${requestId}`) && receipt.command?.finishedAt === null) finishGithubCommand(settings, receipt.id, refusalExitCode);
  }
}

export function prepareVerbPublication(context: ReceiptContext, observations: PublicationObservations) {
  const { candidateFacts, issue, decision, settings, input } = context;
  if (input.command === 'task-triage') observations.issue = issue;
  if (candidateFacts) Object.assign(observations, { candidate: candidateFacts, issue });
  if (!decision) {
    return;
  }

  verifyBodyWriter(settings); observations.writerVerified = true;
}

export function publishVerb(context: ReceiptContext, operation: unknown, observations: PublicationObservations) {
  const { decision, config, actor, input } = context;
  try {
    retryComment(context, observations);
    let result = decision ? recordGithubDecision(config, actor, operation, observations, false) : updateGithubTask(config, actor, operation, undefined, observations, context.checkout);
    if (input.command === 'review' || input.command === 'decide') result = linkDecision(context, input, observations);
    return completedVerb(context, result, observations);
  } catch (error) {
    finishRefusedVerb(context, error);
    throw error;
  }
}

const issueBodySchema = z.object({ body: z.string() });
