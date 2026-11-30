import * as githubProcess from '../github/github-process.js';
import { z } from 'zod';
import { retirePublications } from '../publication/publication-state.js';
import { github, githubPages, type ReadinessConfig } from '../pr/pr-observation.js';
import type { PublicationObservations } from '../pr/pr-status.js';
export { deliverCandidate } from '../delivery/delivery.js';

/** A durable decision receipt precedes this explicitly retryable external publication. */
const publishedPullHeadSchema = z.object({ head: z.object({ sha: z.string() }) });

const githubUserSchema = z.object({ login: z.string() });

const publicationCommentSchema = z.object({ html_url: z.url(), body: z.string(), user: githubUserSchema });

export function publishReviewComment(settings: ReadinessConfig, pr: number, sha: string, verdict: string, notes: string, requestId: string, marker = 'Review', observations?: PublicationObservations) {
  if (!observations?.candidate) retirePublications(settings, settings.issue);
  return reconcileDecisionComment(settings, pr, sha, verdict, notes, requestId, marker, observations);
}

/** Reconcile the exact comment without retiring issue-body publications. */
export function reconcileDecisionComment(settings: ReadinessConfig, pr: number, sha: string, verdict: string, notes: string, requestId: string, marker: string, observations?: PublicationObservations) {
  const root = `repos/${settings.repository}`;
  const current = publishedPullHeadSchema.parse(github(`${root}/pulls/${pr}`));
  if (current.head.sha !== sha) throw new Error('Decision candidate changed before comment publication');
  const user = observations?.writerVerified ? { login: settings.bodyWriter } : githubUserSchema.parse(github('user'));
  const body = decisionCommentBody(sha, verdict, notes, requestId, marker);
  const endpoint = `${root}/issues/${pr}/comments`;
  const exists = () => githubPages(endpoint, publicationCommentSchema).find(comment => comment.body === body && comment.user.login === user.login);
  if (!exists()) githubProcess.githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
    encoding: 'utf8', input: JSON.stringify({ body }), timeout: 30000, maxBuffer: 1048576, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const comment = exists();
  if (!comment) throw new Error('Decision comment readback failed; retry the same decide or review command');
  return comment.html_url;
}

export function decisionCommentBody(sha: string, verdict: string, notes: string, requestId: string, marker: string) {
  return `${marker}: ${verdict.toUpperCase()} @ ${sha}\n\n${notes}\n\n<!-- ${requestId} -->`;
}
