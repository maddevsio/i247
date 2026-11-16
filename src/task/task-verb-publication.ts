import { releaseTaskCheckouts } from './task-checkout.js';
import { senderTag } from '../bootstrap/sender-tag.js';
import { triageNotification } from './task-sinking.js';
import { z } from 'zod';
import { agentAlias, assignmentAlias } from '../bootstrap/agent-alias.js';
import { currentDecision, readBodyState } from '../github/github-body.js';
import { finishGithubCommand, recordGithubDecision, updateGithubTask } from '../github/github-update.js';
import { github, verifyBodyWriter } from '../pr/pr-observation.js';
import { prStatus, type PublicationObservations } from '../pr/pr-status.js';
import { publishReviewComment } from '../cli/verb-publication.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

import type { OwnedVerbInput } from './task-verb-input.js';
import type { ReceiptContext } from './task-verb-receipt.js';

function retryComment(context: ReceiptContext, observations: PublicationObservations) {
  const { retained, decision, state, requestId, config, actor, input } = context;
  if (retained && decision && state?.requests.some(r => r.id === `comment-${requestId}` && r.publication?.status === 'pending')) {
    recordGithubDecision(config, actor, { projectId: input.projectId, issue: input.issue, requestId: `comment-${requestId}`, action: 'retry' });
    delete observations.issue;
    delete observations.candidate;
  }
}

function linkDecision(context: ReceiptContext, input: Extract<OwnedVerbInput, { command: 'review' | 'decide' }>, observations: PublicationObservations) {
  const { settings, endpoint, issue, policy, purpose, pull, requestId, config, actor, common } = context;
  const recorded = readBodyState((observations.issue ?? z.object({ body: z.string() }).parse(github(endpoint))).body, issue.html_url);
  const coversPurpose = settings.outcomes.some(row => (policy!.criterion ? row.id === policy!.criterion : row.source === (purpose === 'review' ? 'review' : 'decision'))
    && currentDecision(recorded, purpose!, row.id, pull!.head.sha, policy!.roles)?.id === requestId);
  if (!coversPurpose) {
    throw new VerbRefusal(`Decision recorded no current-cycle ${purpose} criterion; release and reassign the decision scope`);
  }
  const reference = publishReviewComment(settings, input.pr, pull!.head.sha, input.verdict, input.notes, requestId, policy!.marker, observations);
  const latest = readBodyState((observations.issue ?? z.object({ body: z.string() }).parse(github(endpoint))).body, issue.html_url)!;
  const linkId = `comment-${requestId}`;
  return recordGithubDecision(config, actor, latest.requests.some(r => r.id === linkId)
    ? { projectId: input.projectId, issue: input.issue, requestId: linkId, action: 'retry' }
    : { ...common, expectedVersion: latest.version, requestId: linkId, action: 'link-comment', decisionId: requestId, reference }, observations);

}

function completedVerb(context: ReceiptContext, result: ReturnType<typeof updateGithubTask> | ReturnType<typeof recordGithubDecision>, observations: PublicationObservations) {
  const { decision, settings, requestId, input, endpoint, issue, state, coordinator, actor, assignment } = context;
  if (decision) finishGithubCommand(settings, requestId, 0, observations);
  const assignedState = input.command === 'task-assign' ? readBodyState(z.object({ body: z.string() }).parse(github(endpoint)).body, issue.html_url)! : state!;
  if (input.command === 'task-assign') releaseTaskCheckouts(settings.repository, input.issue, assignedState);
  const alias = input.command === 'task-assign' ? assignmentAlias(input.issue, [assignedState.assignment, ...assignedState.decisionAssignments].find(a => a?.active && a.role === input.targetRole)!) : coordinator ? agentAlias(actor.role, input.issue, state!.assignment!.workCycle) : assignmentAlias(input.issue, assignment!);
  if (input.command === 'task-triage') return { command: input.command, requestId, alias, result, next: triageNotification(input.issue, readBodyState(observations.issue!.body, issue.html_url)!.triage!) };
  return { command: input.command, requestId, alias, senderTag: senderTag(context.config, input.projectId, input.command === 'task-assign' ? input.targetRole : actor.role, alias), result, next: input.command === 'task-assign' ? `Title the assigned thread: ${alias}` : (input.command === 'review' || input.command === 'decide') ? publishedDecisionNext(context, observations) : 'Read task-status for the current owner and next action' };
}

/** Select the following step from final published decisions, rather than an intermediate hint. */
function publishedDecisionNext(context: ReceiptContext, observations: PublicationObservations) {
  const candidate = observations.candidate!;
  const metadata = readBodyState(observations.issue!.body, context.issue.html_url);
  const current = prStatus(context.settings, { ...candidate, metadata }, observations.ci.get(candidate.pull.head.sha));
  return current.blockers[0]?.next ?? 'Delivery ready';
}

function finishRefusedVerb(context: ReceiptContext, error: unknown) {
  const { endpoint, issue, requestId, settings } = context;
  if (error instanceof VerbRefusal && !/^(Publication pending:|Canonical write failed or uncertain:)/.test(error.message)) {
    const latest = readBodyState(z.object({ body: z.string() }).parse(github(endpoint)).body, issue.html_url);
    for (const receipt of latest?.requests ?? []) {
      if ((receipt.id === requestId || receipt.id === `comment-${requestId}`) && receipt.command?.finishedAt === null) finishGithubCommand(settings, receipt.id, 2);
    }
  }
}

export function prepareVerbPublication(context: ReceiptContext, observations: PublicationObservations) {
  const { candidateFacts, issue, decision, settings, input } = context;
  if (input.command === 'task-triage') observations.issue = issue;
  if (candidateFacts) Object.assign(observations, { candidate: candidateFacts, issue });
  if (decision) { verifyBodyWriter(settings); observations.writerVerified = true; }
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

