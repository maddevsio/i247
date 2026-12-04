import { observedRequirements, requirements } from './github-requirements.js';
import { historyProtection, type HistorySettings, type ObservedHistoryPull } from '../runtime/history-protection.js';
import { withIssueWriter } from './issue-writer.js';
import type { Actor } from '../config/authorization.js';
import { refuseUnfinishedCommand } from '../cli/command-receipt.js';
import { assertBodyBudget } from '../github/body-budget.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { readBodyState, replaceBodyState, type BodyState } from './github-body.js';
import { github, verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import { issueProtocolState, issueRecordGeneration, publishIssueRecord } from './github-issue-records.js';
import { transitionRecord } from './github-comment-record.js';

type RequirementsSource = string | (() => string | null);
type PublicationPull = { head: { sha: string }; state: string; merged: boolean };

const issueBodySchema = z.object({ body: z.string().nullable() });

/** CLI publication admission observes the issue before any publisher can write. */
const publicationPullSchema = z.object({ head: z.object({ sha: z.string() }), state: z.string(), merged: z.boolean() });

export function admitPublicationWriter(settings: ReadinessConfig, actor: Actor) {
  const issue = issueBodySchema.parse(github(`repos/${settings.repository}/issues/${settings.issue}`));
  const state = issueProtocolState(settings, { ...issue, html_url: `https://github.com/${settings.repository}/issues/${settings.issue}` });
  supersedePublications(settings, state, undefined, issue.body ?? '');
  refuseUnfinishedCommand(state, actor);
}

/** Retire stale candidates through one path; saved decisions retain their original evidence. */
export function supersedePublications(settings: Pick<ReadinessConfig, 'repository' | 'taskSections'>, state: BodyState | null,
  observePull = (number: number): PublicationPull | null => publicationPullSchema.parse(github(`repos/${settings.repository}/pulls/${number}`)),
  body?: RequirementsSource,
) {
  if (!state) return;
  let requirementsHash: string | null | undefined;
  const pulls = new Map<number, PublicationPull>();
  for (const receipt of state.requests) {
    const publication = receipt.publication;
    if (!publication || retiredOrCompleted(publication, receipt.command)) continue;
    if (requirementsHash === undefined) requirementsHash = liveRequirementsHash(state, body, settings.taskSections);
    if (state.requirements.hash !== requirementsHash || state.assignment?.workCycle !== publication.workCycle) {
      publication.status = 'superseded';
      continue;
    }
    let pull = pulls.get(publication.pr);
    if (!pull) {
      const observed = observePull(publication.pr);
      if (!observed) continue;
      pull = observed;
      pulls.set(publication.pr, pull);
    }
    if (pull.head.sha !== publication.sha || pull.state === 'closed' || pull.merged) publication.status = 'superseded';
  }
}

function liveRequirementsHash(state: BodyState, body: RequirementsSource | undefined, sections?: string[]) {
  if (typeof body === 'function') return body();
  if (body === undefined) return state.requirements.hash;
  if (issueRecordGeneration(body)) return observedRequirements(body, sections)?.hash ?? null;
  return requirements(body, sections).hash;
}

/** A body writer retires observed receipts durably, preserving all other metadata. */
export function retiredPublicationBody(settings: HistorySettings, body: string, url: string, observedPull?: ObservedHistoryPull) {
  const state = readBodyState(body, url, settings.taskSections);
  const original = JSON.stringify(state);
  supersedePublications(settings, state, undefined, body);
  if (!state) { assertBodyBudget(body, settings.metadataBudgetBytes); return body; }
  const protection = historyProtection(settings, state, observedPull);
  const prepared = replaceBodyState(body, state, settings.metadataBudgetBytes, undefined, protection);
  if (prepared === body && JSON.stringify(state) === original) return body;
  state!.version++;
  state!.updatedAt = new Date().toISOString();
  return replaceBodyState(body, state!, settings.metadataBudgetBytes, undefined, protection);
}

/** Persist retirement before non-metadata side effects, with preflight and exact readback. */
export function retirePublications(settings: ReadinessConfig, number: number, reserved = false, observedBody?: string, observedPull?: ObservedHistoryPull): boolean {
  if (!reserved) return withIssueWriter(settings.repository, number, () => retirePublications(settings, number, true, observedBody, observedPull));
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const schema = issueBodySchema;
  const before = observedBody === undefined ? schema.parse(github(endpoint)) : { body: observedBody };
  if (before.body === null) return false;
  const generation = issueRecordGeneration(before.body);
  if (generation) return retireCommentPublications(settings, number, before.body, generation);
  const body = retiredPublicationBody(settings, before.body, `https://github.com/${settings.repository}/issues/${number}`, observedPull);
  if (body === before.body) return false;
  verifyBodyWriter(settings);
  if (schema.parse(github(endpoint)).body !== before.body) throw new VerbRefusal('Issue changed before retirement; retry the command');
  github(endpoint, { body });
  if (schema.parse(github(endpoint)).body !== body) throw new VerbRefusal('Retirement readback mismatch; retry the command');
  return true;
}

function retireCommentPublications(settings: ReadinessConfig, number: number, body: string, generation: string) {
  const issue = { body, html_url: `https://github.com/${settings.repository}/issues/${number}` };
  const before = issueProtocolState(settings, issue)!;
  const after = structuredClone(before);
  supersedePublications(settings, after, undefined, body);
  after.updatedAt = new Date().toISOString();
  const record = transitionRecord(before, after, generation);
  if (!record) return false;
  verifyBodyWriter(settings);
  publishIssueRecord(settings, record);
  return true;
}

function retiredOrCompleted(publication: NonNullable<BodyState['requests'][number]['publication']>, command: BodyState['requests'][number]['command']) {
  return publication.status === 'superseded' || (publication.status !== 'pending' && command?.finishedAt !== null);
}
