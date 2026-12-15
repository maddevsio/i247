import { observedRequirements } from './github-requirements.js';
import { withIssueWriter } from './issue-writer.js';
import type { Actor } from '../config/authorization.js';
import { refuseUnfinishedCommand, requireSameGithubWriter } from '../cli/command-receipt.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { BodyState } from './github-body.js';
import { github, verifyBodyWriter, type ReadinessConfig } from '../pr/observation.js';
import { issueProtocolState } from './github-issue-records.js';
import { saveIssueFacts } from './installation-issue-state.js';

type RequirementsSource = string | (() => string | null);
type PublicationPull = { head: { sha: string }; state: string; merged: boolean };

const issueBodySchema = z.object({ body: z.string().nullable() });

/** CLI publication admission observes the issue before any publisher can write. */
const publicationPullSchema = z.object({ head: z.object({ sha: z.string() }), state: z.string(), merged: z.boolean() });

export function admitPublicationWriter(settings: ReadinessConfig, actor: Actor) {
  const issue = issueBodySchema.parse(github(`repos/${settings.repository}/issues/${settings.issue}`));
  const state = issueProtocolState(settings, { ...issue, html_url: `https://github.com/${settings.repository}/issues/${settings.issue}` });
  supersedePublications(settings, state, undefined, issue.body ?? '');
  requireSameGithubWriter(state?.requests.find(receipt => receipt.publication?.status === 'pending'));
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
  return observedRequirements(body, sections)?.hash ?? null;
}

/** Retire stale receipts before the next side effect. Human requirements stay untouched. */
export function retirePublications(settings: ReadinessConfig, number: number, reserved = false, observedBody?: string, observedPull?: PublicationPull & { number: number }): boolean {
  if (!reserved) return withIssueWriter(settings.repository, number, () => retirePublications(settings, number, true, observedBody, observedPull));
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const body = observedBody ?? issueBodySchema.parse(github(endpoint)).body;
  const state = issueProtocolState(settings, { body, html_url: `https://github.com/${settings.repository}/issues/${number}` });
  if (!state) return false;
  const before = JSON.stringify(state.requests);
  supersedePublications(settings, state, observedPull ? pr => pr === observedPull.number ? observedPull : publicationPullSchema.parse(github(`repos/${settings.repository}/pulls/${pr}`)) : undefined, body ?? '');
  if (JSON.stringify(state.requests) === before) return false;
  verifyBodyWriter(settings);
  if (issueBodySchema.parse(github(endpoint)).body !== body) throw new VerbRefusal('Issue changed before retirement; retry the command');
  const version = state.version++;
  state.updatedAt = new Date().toISOString();
  saveIssueFacts(state, version, settings.installation);
  return true;
}

function retiredOrCompleted(publication: NonNullable<BodyState['requests'][number]['publication']>, command: BodyState['requests'][number]['command']) {
  return publication.status === 'superseded' || (publication.status !== 'pending' && command?.finishedAt !== null);
}
