import type { ReadinessConfig } from '../pr/pr-observation.js';
import type { BodyState } from './github-body.js';
import { publishIssueEvent, type IssueEvent } from './github-issue-event.js';
import { digest } from './github-requirements.js';
import { requirementEditTimes } from './github-requirement-revision.js';

const shortLength = 12;
const shortDecisionNoteLength = 140;
type RenderedEvent = { event: IssueEvent; markdown: string };
type Settings = Pick<ReadinessConfig, 'repository' | 'issue' | 'bodyWriter'>;

const eventId = (issue: string, action: string, operation: string) => digest([issue, action, operation]);
const short = (sha: string) => sha.slice(0, shortLength);
const urlFor = (settings: Settings, path: string) => `https://github.com/${settings.repository}/${path}`;
const issueLink = (settings: Settings) => `[#${settings.issue}](${urlFor(settings, `issues/${settings.issue}`)})`;
const pullLink = (settings: Settings, pr: number) => `[PR #${pr}](${urlFor(settings, `pull/${pr}`)})`;
const inline = (value: string) => value.replace(/[\\`*_[\]<>]/g, '\\$&').replace(/[\r\n]/g, ' ');

export function requirementReference(requirements: BodyState['requirements']) {
  const ref = `sha256:${short(requirements.hash)}`;
  return requirements.editId ? `GitHub edit \`${requirements.editId}\` (${ref})` : ref;
}

function revision({ hash, editId }: BodyState['requirements']) {
  return { sha256: hash, ...(editId ? { editId } : {}) };
}

function assignmentEditGuidance(settings: Settings, id?: string) {
  const date = id && requirementEditTimes(settings, [id]).get(id);
  return date ? ` In the issue header, open **Edited** and select \`${date}\`.` : '';
}

function reconcileEditGuidance(settings: Settings, from?: string, to?: string) {
  const times = requirementEditTimes(settings, [from, to]);
  const previous = from && times.get(from);
  const accepted = to && times.get(to);
  if (!previous && !accepted) return ' The previous and accepted revisions could not be located in GitHub edit history.';
  const prior = previous ? ` Select the previous revision at \`${previous}\`.` : ' The previous revision could not be located in GitHub edit history.';
  const current = accepted ? ` Select the accepted revision at \`${accepted}\`.` : ' The accepted revision could not be located in GitHub edit history.';
  return ` In the issue header, open **Edited**.${prior}${current}`;
}

function assignmentOutcome(settings: Settings, state: BodyState, assignmentId?: string): RenderedEvent | null {
  const assignment = state.assignment;
  if (!assignment?.active || assignment.id !== assignmentId) return null;
  const accepted = revision(state.requirements);
  return { event: { v: 1, event: 'assigned', id: eventId(state.issue, 'assigned', assignmentId), data: { owner: assignment.owner, revision: accepted } },
    markdown: `Assigned to ${inline(assignment.owner)}. Accepted ${issueLink(settings)} requirements at \`${short(accepted.sha256)}\`.${assignmentEditGuidance(settings, accepted.editId)}` };
}

function releaseOutcome(settings: Settings, state: BodyState, requestId: string, assignmentId?: string): RenderedEvent | null {
  const assignment = state.assignment;
  if (!assignment || assignment.active || assignment.id !== assignmentId) return null;
  return { event: { v: 1, event: 'released', id: eventId(state.issue, 'released', requestId), data: { assignmentEventId: eventId(state.issue, 'assigned', assignment.id) } },
    markdown: `Released ${inline(assignment.owner)}. ${issueLink(settings)} is available for reassignment.` };
}

function reconcileOutcome(settings: Settings, state: BodyState, requestId: string): RenderedEvent | null {
  const before = state.requirementsHistory.at(-1)?.requirements;
  if (!before || before.hash === state.requirements.hash) return null;
  const from = revision(before), to = revision(state.requirements);
  const staleReview = state.decisions.some(item => item.purpose === 'review' && item.requirementsHash === from.sha256
    && item.revokedAt === null && state.requests.some(request => request.id === item.id && request.publication?.status === 'published'));
  const suffix = staleReview ? '\n\nThe previous review applies to the old revision.' : '';
  return { event: { v: 1, event: 'reconciled', id: eventId(state.issue, 'reconciled', requestId), data: { from, to } },
    markdown: `Accepted updated ${issueLink(settings)} requirements: \`${short(from.sha256)}\` → \`${short(to.sha256)}\`.${reconcileEditGuidance(settings, from.editId, to.editId)}${suffix}` };
}

function submissionOutcome(settings: Settings, state: BodyState, requestId: string): RenderedEvent | null {
  const candidate = state.requests.find(request => request.id === requestId)?.publication;
  if (candidate?.status !== 'published' || state.progress?.operationId !== requestId) return null;
  const { pr, sha: head } = candidate;
  const revision = `${pr}/${head}/${candidate.workCycle}/${state.requirements.hash}`;
  return { event: { v: 1, event: 'ready_for_review', id: eventId(state.issue, 'ready_for_review', revision), data: { pr, head } },
    markdown: `${pullLink(settings, pr)} is ready for review at \`${short(head)}\`.` };
}

function decisionLink(verdict: BodyState['decisions'][number]['verdict'], reference: string, notes?: string) {
  if (verdict === 'passed') return `[Decision](${reference}).`;
  const reason = notes?.trim();
  if (reason && reason.length <= shortDecisionNoteLength && !/\r|\n|<!--/.test(reason)) {
    return `[${inline(reason)}](${reference})${/[.!?]$/.test(reason) ? '' : '.'}`;
  }
  const label = verdict === 'blocked' ? 'Read what is blocking the PR' : 'Read the requested changes';
  return `[${label}](${reference}).`;
}

function reviewOutcome(settings: Settings, state: BodyState, requestId: string, notes?: string): RenderedEvent | null {
  const decision = state.decisions.find(item => item.id === requestId);
  if (!decision) return null;
  const { pr, sha: head } = decision;
  const pull = urlFor(settings, `pull/${pr}`);
  const reference = decision.evidence.find(link => link.startsWith(`${pull}#issuecomment-`) || link.startsWith(`${pull}#pullrequestreview-`));
  const id = reference && Number(reference.split('-').at(-1));
  const owner = state.decisionAssignments.find(item => item.id === decision.assignmentId)?.owner;
  if (!reference || !id || !owner) return null;
  const event = { passed: 'approved', failed: 'changes_requested', blocked: 'blocked' } as const;
  const reviewLabels = { passed: 'approved', failed: 'requested changes on', blocked: 'reported a blocker on' };
  const acceptanceLabels = { passed: 'accepted', failed: 'returned', blocked: 'reported a blocker on' };
  const label = (decision.purpose === 'review' ? reviewLabels : acceptanceLabels)[decision.verdict];
  const next = decision.verdict !== 'passed' && state.assignment?.active ? ` ${inline(state.assignment.owner)} owns the follow-up.` : '';
  const data = { pr, head, decision: reference.includes('#issuecomment-') ? { commentId: id } : { reviewId: id } };
  return { event: { v: 1, event: event[decision.verdict], id: eventId(state.issue, event[decision.verdict], requestId), data },
    markdown: `${inline(owner)} ${label} ${pullLink(settings, pr)} at \`${short(head)}\`. ${decisionLink(decision.verdict, reference, notes)}${next}` };
}

export function publishCommandOutcome(settings: Settings, state: BodyState, requestId: string, operation: { action?: string; targetId?: string; assignmentId?: string }, decisionNotes?: string) {
  const outcome = commandOutcome(settings, state, requestId, operation, decisionNotes);
  if (outcome) publishIssueEvent(settings, outcome.event, outcome.markdown);
}

function commandOutcome(settings: Settings, state: BodyState, requestId: string, operation: { action?: string; targetId?: string; assignmentId?: string }, decisionNotes?: string) {
  switch (operation.action) {
    case 'assign': return assignmentOutcome(settings, state, operation.targetId);
    case 'release': return releaseOutcome(settings, state, requestId, operation.assignmentId);
    case 'reconcile': return reconcileOutcome(settings, state, requestId);
    case 'progress': return submissionOutcome(settings, state, requestId);
    case 'record': return reviewOutcome(settings, state, requestId, decisionNotes);
    case undefined:
    default: return null;
  }
}

export function publishDeliveryOutcome(settings: Settings, state: BodyState, pr: number, head: string, merge: string) {
  const event = { v: 1, event: 'delivered', id: eventId(state.issue, 'delivered', `${pr}/${head}`), data: { pr } } as const;
  publishIssueEvent(settings, event, `${pullLink(settings, pr)} delivered at [merge commit \`${short(merge)}\`](${urlFor(settings, `commit/${merge}`)}). ${issueLink(settings)} is closed.`);
}
