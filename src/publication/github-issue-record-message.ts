import type { ReadinessConfig } from '../pr/pr-observation.js';
import type { BodyState } from './github-body.js';

const referenceLength = 12;

export function requirementReference({ hash, editId }: BodyState['requirements']) {
  const digest = `sha256:${hash.slice(0, referenceLength)}`;
  return editId ? `GitHub edit \`${editId}\` (${digest})` : digest;
}

export function issueRecordMessage(settings: Pick<ReadinessConfig, 'repository' | 'issue'>, before: BodyState, after: BodyState) {
  if (after.delivery && after.delivery.at !== before.delivery?.at) return deliveryMessage(settings, after.delivery, after.deliveryVerification);
  const assignment = after.assignment;
  if (assignment?.active && assignment.id !== before.assignment?.id) {
    return `Assigned to ${assignment.owner}\nRequirements: ${requirementReference(after.requirements)}`;
  }
  if (before.assignment?.active && !assignment?.active) return `Assignment released\n#${settings.issue} is available for reassignment`;
  if (before.requirements.hash !== after.requirements.hash) {
    const review = previousReview(before);
    return `Requirements reconciled: ${requirementReference(before.requirements)} → ${requirementReference(after.requirements)}${review ? '\nPrevious review applies to the old revision' : ''}`;
  }
  return candidateMessage(settings, before, after);
}

function deliveryMessage(settings: Pick<ReadinessConfig, 'repository'>, delivery: NonNullable<BodyState['delivery']>, verification: BodyState['deliveryVerification']) {
  const merge = verification?.mergeCommit ?? delivery.mergeCommit;
  return `Delivered: ${pullReference(settings, delivery.pr)}\nMerge: ${typeof merge === 'string' ? merge.slice(0, referenceLength) : 'unavailable'}\nIssue closed`;
}

function previousReview(state: BodyState) {
  return state.decisions.some(item => item.purpose === 'review' && item.requirementsHash === state.requirements.hash
    && item.revokedAt === null && state.requests.some(request => request.id === item.id && request.publication?.status === 'published'));
}

function candidateMessage(settings: Pick<ReadinessConfig, 'repository'>, before: BodyState, after: BodyState) {
  const oldPublications = new Set(before.requests.filter(request => request.publication?.status === 'published').map(request => request.id));
  const published = after.requests.find(request => request.publication?.status === 'published'
    && !oldPublications.has(request.id) && request.publication.issueAnnouncement !== true);
  const candidate = published?.publication;
  if (!candidate) return '';
  const reference = pullReference(settings, candidate.pr);
  const head = candidate.sha.slice(0, referenceLength);
  if (published.id === after.progress?.operationId) {
    candidate.issueAnnouncement = true;
    return `Ready for review: ${reference}\nHead: ${head}`;
  }
  const decision = after.decisions.find(item => published.id === `comment-${item.id}` && item.purpose === 'review');
  if (!decision) return '';
  candidate.issueAnnouncement = true;
  const owner = after.decisionAssignments.find(item => item.id === decision.assignmentId)?.owner;
  const verdict = { passed: 'Approved', failed: 'Changes requested', blocked: 'Blocked' }[decision.verdict];
  return `${verdict} by ${owner}: ${reference}\nHead: ${head}`;
}

function pullReference({ repository }: Pick<ReadinessConfig, 'repository'>, pr: number) {
  return `[PR #${pr}](https://github.com/${repository}/pull/${pr})`;
}
