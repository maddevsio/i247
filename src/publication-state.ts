import { assertBodyBudget } from './body-budget.js';
import { z } from 'zod';
import { VerbRefusal } from './verb-refusal.js';
import { readBodyState, replaceBodyState, type BodyState } from './github-body.js';
import { github, verifyBodyWriter, type ReadinessConfig } from './pr-observation.js';

type PublicationPull = { head: { sha: string }; state: string; merged: boolean };

/** Supersession is observed from native PR facts; saved decisions retain their original SHA. */
export function supersedePublications(settings: Pick<ReadinessConfig, 'repository'>, state: BodyState | null,
  observePull = (number: number): PublicationPull | null => z.object({ head: z.object({ sha: z.string() }), state: z.string(), merged: z.boolean() }).parse(github(`repos/${settings.repository}/pulls/${number}`)),
) {
  const pulls = new Map<number, PublicationPull>();
  for (const receipt of state?.requests ?? []) {
    const publication = receipt.publication;
    if (publication?.status !== 'pending') continue;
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

/** A body writer retires observed receipts durably, preserving all other metadata. */
export function retiredPublicationBody(settings: Pick<ReadinessConfig, 'repository' | 'metadataBudgetBytes'>, body: string, url: string) {
  const state = readBodyState(body, url);
  const original = JSON.stringify(state);
  supersedePublications(settings, state);
  if (!state) { assertBodyBudget(body, settings.metadataBudgetBytes); return body; }
  const prepared = replaceBodyState(body, state, settings.metadataBudgetBytes);
  if (prepared === body && JSON.stringify(state) === original) return body;
  state!.version++;
  state!.updatedAt = new Date().toISOString();
  return replaceBodyState(body, state!, settings.metadataBudgetBytes);
}

/** Persist retirement before non-metadata side effects, with preflight and exact readback. */
export function retirePublications(settings: ReadinessConfig, number: number) {
  const endpoint = `repos/${settings.repository}/issues/${number}`;
  const schema = z.object({ body: z.string().nullable() });
  const before = schema.parse(github(endpoint));
  if (before.body === null) return false;
  const body = retiredPublicationBody(settings, before.body, `https://github.com/${settings.repository}/issues/${number}`);
  if (body === before.body) return false;
  verifyBodyWriter(settings);
  if (schema.parse(github(endpoint)).body !== before.body) throw new VerbRefusal('Issue changed before retirement; retry the command');
  github(endpoint, { body });
  if (schema.parse(github(endpoint)).body !== body) throw new VerbRefusal('Retirement readback mismatch; retry the command');
  return true;
}
