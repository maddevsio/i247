import { requireAppLinkedIssue } from './linked-issue.js';
import type { CiJob } from '../ci/evidence.js';
import { defaultPrProseLimits } from '../config/pr-prose-limits.js';
import { createHash } from 'node:crypto';
import type { Actor } from '../config/authorization.js';
import { refusePendingPublication } from '../publication/github-body.js';
import * as issueWriter from '../publication/issue-writer.js';
import { end, readinessMarkdown, replaceReadiness, start } from './readiness-markdown.js';
import { observePublication } from './candidate-observation.js';
import { observeCi } from './ci-observation.js';
import * as prObservation from './observation.js';
import { conciseProse } from './body-input.js';
import { bodyProse } from './body-facts.js';
import { readbackFacts, type PublicationObservations } from './publication-types.js';
import { prStatus } from './readiness.js';
import { writePrStateLabel } from './state-label.js';
import { supersedePublications } from '../publication/state.js';

const guardedProseByteLimit = 32_768;

/** Compare candidate identity and body; GitHub recomputes integration facts asynchronously. */
export function samePull(actual: prObservation.PrObservation['pull'], expected: prObservation.PrObservation['pull']) {
  const normalized = (pull: prObservation.PrObservation['pull']) => ({
    number: pull.number, head: { sha: pull.head.sha, ref: pull.head.ref }, base: pull.base?.sha,
    state: pull.state, draft: pull.draft, merged: pull.merged,
    merge_commit_sha: pull.merged ? pull.merge_commit_sha : null, body: pull.body,
  });
  return JSON.stringify(normalized(actual)) === JSON.stringify(normalized(expected));
}

/** Explicit sole-writer publication: observe, guard, mutate once, then exact readback. */
export function publishReadiness(config: prObservation.ReadinessConfig, number: number, expectedHead?: string, prose?: { text: string; expectedBodyHash: string }, actor?: Actor) {
  return issueWriter.withIssueWriter(config.repository, config.issue, () => {
    const result = publishWithJobs(config, number, new Map(), expectedHead, prose, undefined, actor);
    writePrStateLabel(config, number, result.stateLabel);
    return result;
  });
}

export function publishWithJobs(config: prObservation.ReadinessConfig, number: number, completedJobs: Map<string, CiJob[]>, expectedHead?: string, prose?: { text: string; expectedBodyHash: string }, observations?: PublicationObservations, actor?: Actor, observed?: prObservation.PrObservation) {
  const first = observePublication(config, number, actor, observed);
  if (expectedHead !== undefined && first.pull.head.sha !== expectedHead) throw new Error('Publication candidate SHA is stale');
  const firstCi = observeCi(config, first, completedJobs, observations);
  const status = prStatus(config, first, firstCi);
  if (prose) {
    if (Buffer.byteLength(prose.text) > guardedProseByteLimit || prose.text.includes(start) || prose.text.includes(end)) throw new Error('Invalid guarded prose input');
    Object.assign(status.body, bodyProse(prose.text));
  }
  status.body.summary = conciseProse(status.body.summary, config.prBody?.summaryLimit ?? defaultPrProseLimits.summaryLimit, 'Summary');
  status.body.notes = conciseProse(status.body.notes, config.prBody?.notesLimit ?? defaultPrProseLimits.notesLimit, 'Notes');
  const section = readinessMarkdown(status);
  const current = first.pull.body ?? '';
  let body: string;
  if (prose) body = guardedProse(config, first, current, section, prose);
  else body = replaceReadiness(current, section);
  requireAppLinkedIssue(config, body);
  if (body === current) return { changed: false, url: first.pull.html_url, head: first.pull.head.sha, stateLabel: status.stateLabel, [readbackFacts]: first };
  prObservation.github(`repos/${config.repository}/pulls/${number}`, { body });
  const readback = { ...first, pull: prObservation.observePull(config, number) };
  if (!samePull(readback.pull, { ...first.pull, body })) throw new Error('Publication readback mismatch; outcome uncertain, inspect before explicit retry');
  return { changed: true, url: first.pull.html_url, head: first.pull.head.sha, stateLabel: status.stateLabel, [readbackFacts]: readback };
}

function guardedProse(config: prObservation.ReadinessConfig, first: prObservation.PrObservation, current: string, section: string, prose: { text: string; expectedBodyHash: string }): string {
  supersedePublications(config, first.metadata);
  refusePendingPublication(first.metadata);
  const desired = replaceReadiness(prose.text, section);
  if (createHash('sha256').update(current).digest('hex') !== prose.expectedBodyHash) {
    if (current !== desired) throw new Error('Prose body hash changed; reconcile before explicit retry');
  }
  return desired;
}
