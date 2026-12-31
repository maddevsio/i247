import { withIssueWriter } from './issue-writer.js';
import { syncCooperativeMarkers } from '../task/cooperative-ownership.js';
import { issueProtocolState } from './github-issue-records.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { z } from 'zod';
import { writeIssue } from './github-body-write.js';
import { type BodyState } from './github-body.js';
import { finishGithubCommand } from './github-command.js';
import { rethrowGithubRateLimit } from '../github/process.js';
import { requirements } from './github-requirements.js';
import type { IssueResponse } from '../task/github-update-input.js';
import { issueResponse } from '../task/github-update-input.js';
import { github, type ReadinessConfig } from '../pr/observation.js';
import { syncIssueStateLabel, writePrStateLabel } from '../pr/state-label.js';
import type { PublicationObservations } from '../pr/status.js';
import { confirmPrCheck, prCheck, readbackFacts } from '../pr/status.js';
import { unmanagedSectionRefusal } from '../pr/check-state.js';
import { UnmanagedPrSections } from '../pr/readiness-markdown.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const livePullHeadSchema = z.object({ head: z.object({ sha: commitShaSchema }) });

/** Only fixed diagnostic facts escape; process messages can contain request bodies or credentials. */
export function publicationError(error: unknown): Error {
  if (error instanceof UnmanagedPrSections) return new VerbRefusal(error.message);
  const detail = error instanceof Error ? error.message + ('stderr' in error ? String(error.stderr) : '') : '';
  const http = /\bHTTP[ :]+([45]\d{2})\b/i.exec(detail);
  if (http) return new VerbRefusal(`GitHub API error (HTTP ${http[1]})`);
  const fact = /^(BODY readback mismatch|Publication readback mismatch|PR facts changed before publication|Publication candidate SHA is stale|Issue changed before write|Publication requirements\/cycle (?:are stale|changed)|Authorized candidate publication did not complete|Confirmed candidate changed)\b/.exec(detail);
  if (fact) {
    const changed = /^(?:PR facts changed before publication|Issue changed before write): ([a-z_, ]+); reconcile and explicitly retry$/.exec(detail);
    const names = changed?.[1].split(', ').filter(name => ['head', 'body', 'draft', 'state', 'merged', 'merge_commit_sha', 'number', 'html_url', 'user', 'issue', 'checks', 'reviews', 'ci', 'issue metadata version', 'issue body'].includes(name));
    return new VerbRefusal(`Publication error: ${fact[1]}${names?.length ? ': ' + names.join(', ') : ''}`);
  }
  const kind = error instanceof Error && /^(Error|TypeError|SyntaxError|RangeError|ZodError)$/.test(error.name) ? error.name : 'Unknown error';
  return new VerbRefusal(`${kind}: publication failed; no safe diagnostic fact available`);
}

function checkAuthorizedCandidate(settings: ReadinessConfig, publication: NonNullable<BodyState['requests'][number]['publication']>, observations?: PublicationObservations) {
  const checked = prCheck(settings, publication.pr, publication.sha, observations);
  if (!checked.published || checked.head !== publication.sha) {
    throw checked[unmanagedSectionRefusal] ?? new Error('Authorized candidate publication did not complete');
  }
  return checked;
}

function finishPublication(settings: ReadinessConfig, endpoint: string, requestId: string, changed: boolean, observations?: PublicationObservations, readback?: IssueResponse) {
  let observed = readback ?? issueResponse.parse(github(endpoint));
  let state = issueProtocolState(settings, observed)!;
  let receipt = state.requests.find(r => r.id === requestId)!;
  if (!receipt.publication) return { changed, status: 'recorded', version: state.version, url: observed.html_url };
  try {
    if (state.requirements.hash !== requirements(observed.body, settings.taskSections).hash || state.assignment?.workCycle !== receipt.publication.workCycle) throw new Error('Publication requirements/cycle are stale');
    if (receipt.publication.error !== null) {
      receipt.publication.error = null; state.version++; state.updatedAt = new Date().toISOString();
      observed = writeIssue(endpoint, observed, state, settings, observations);
    }
    // Keep the last verified PR projection until confirmation renders this canonical receipt.
    const published = checkAuthorizedCandidate(settings, receipt.publication, observations);
    // The canonical issue readback remains owned here; writeIssue preflights it before mutation.
    state = issueProtocolState(settings, observed)!;
    receipt = state.requests.find(r => r.id === requestId)!;
    if (receipt.publication!.status === 'published' && !published.changed) {
      writePrStateLabel(settings, receipt.publication!.pr, published.stateLabel);
      return publicationResult({ changed, state, observed, head: published.head, requestId, ready: published.ready, blockers: published.blockers });
    }
    receipt.publication!.status = 'published'; receipt.publication!.error = null;
    state.version++; state.updatedAt = new Date().toISOString();
    writeIssue(endpoint, observed, state, settings, observations);
    const confirmed = confirmPrCheck(settings, receipt.publication!.pr, published, state);
    if (observations) observations.candidate = confirmed[readbackFacts];
    writePrStateLabel(settings, receipt.publication!.pr, confirmed.stateLabel);
    const blockers = confirmed.blockers.filter(b => b.criterion !== 'Incoming required table was missing/stale; truthful table now published');
    return publicationResult({ changed: changed || published.changed || confirmed.changed, state, observed, head: published.head, requestId, ready: blockers.length === 0, blockers });
  } catch (error) {
    return publicationFailure(error, settings, endpoint, requestId, observations);
  }
}

/** Preserve the original start through publication failures and explicit same-request retries. */
export function finishMutation(settings: ReadinessConfig, endpoint: string, requestId: string, changed: boolean, observations?: PublicationObservations, complete = true, readback?: IssueResponse) {
  const result = finishPublication(settings, endpoint, requestId, changed, observations, readback);
  if (settings.issueStateLabels || settings.policy?.labelPrefix) {
    const observed = readback ?? issueResponse.parse(github(endpoint));
    const state = issueProtocolState(settings, observed)!;
    const receipt = state.requests.find(r => r.id === requestId)!;
    if (receipt.mutation && ['assign', 'release'].includes(receipt.mutation.action)) {
      syncAssignmentRoute(settings, endpoint);
    }
  }
  if (!complete) return result;
  const version = finishGithubCommand(settings, requestId, 0, observations);
  return { ...result, version };
}

function syncAssignmentRoute(settings: ReadinessConfig, endpoint: string) {
  const policy = settings.policy;
  if (!policy?.labelPrefix) return syncIssueStateLabel(settings);
  try {
    withIssueWriter(settings.repository, settings.issue, () => {
      const observed = issueResponse.parse(github(endpoint));
      const latest = issueProtocolState(settings, observed);
      if (!latest) throw new VerbRefusal('Cannot synchronize routing without local assignment evidence');
      syncCooperativeMarkers(policy, settings.repository, settings.issue, latest.assignment?.active === true);
      syncIssueStateLabel(settings);
    });
  } catch (error) {
    throw new VerbRefusal('Publication pending: routing marker update unverified; retry the same operation', { cause: error });
  }
}

function publicationFailure(error: unknown, settings: ReadinessConfig, endpoint: string, requestId: string, observations?: PublicationObservations): never {

  rethrowGithubRateLimit(error);
  const failure = publicationError(error);
  const reason = failure.message;
  let movedHead: string | undefined;
  try {
    const latest = issueResponse.parse(github(endpoint));
    const retained = issueProtocolState(settings, latest)!;
    const pending = retained.requests.find(r => r.id === requestId)!.publication!;
    if (retained.requests.find(r => r.id === requestId)!.tool === 'github.decision') {
      const live = livePullHeadSchema.parse(github(`repos/${settings.repository}/pulls/${pending.pr}`));
      if (live.head.sha !== pending.sha) movedHead = live.head.sha;
    }
    pending.status = 'pending'; pending.error = reason;
    retained.version++; retained.updatedAt = new Date().toISOString();
    writeIssue(endpoint, latest, retained, settings, observations);
  } catch (error) {
    rethrowGithubRateLimit(error);
    /* The previously recorded pending receipt remains the recovery source if API is unavailable. */ }
  if (movedHead) throw new VerbRefusal(`Publication pending: ${reason}; canonical result preserved; head moved to ${movedHead}; wait for task-impl on it (task-status), then review that SHA`);
  const retry = error instanceof UnmanagedPrSections
    ? `Rerun the original command unchanged from the publisher’s assigned session (requestId=${requestId}).`
    : `Retry the same command with requestId=${requestId}; no new decision or cycle.`;
  failure.message = `Publication pending: ${reason}; canonical result preserved. ${retry}`;
  throw failure;
}

type PublishedProjection = {
  changed: boolean; state: BodyState; observed: IssueResponse; head: string;
  requestId: string; ready: boolean; blockers: ReturnType<typeof prCheck>['blockers'];
};
function publicationResult({ changed, state, observed, head, requestId, ready, blockers }: PublishedProjection) {
  return { changed, status: 'published', version: state.version, url: observed.html_url, head,
    retryRef: requestId, ready, complete: ready, blockers,
    next: blockers.map(b => b.next).join('; ') || 'Delivery ready' };
}
