import { z } from 'zod';
import type { BodyState } from './github-body.js';
import { github, type ReadinessConfig } from './pr-observation.js';

/** Supersession is observed from native PR facts; saved decisions retain their original SHA. */
export function supersedePublications(settings: Pick<ReadinessConfig, 'repository'>, state: BodyState | null) {
  const pulls = new Map<number, { head: { sha: string }; state: string; merged: boolean }>();
  for (const receipt of state?.requests ?? []) {
    const publication = receipt.publication;
    if (publication?.status !== 'pending') continue;
    let pull = pulls.get(publication.pr);
    if (!pull) {
      pull = z.object({ head: z.object({ sha: z.string() }), state: z.string(), merged: z.boolean() }).parse(github(`repos/${settings.repository}/pulls/${publication.pr}`));
      pulls.set(publication.pr, pull);
    }
    if (pull.head.sha !== publication.sha || pull.state === 'closed' || pull.merged) publication.status = 'superseded';
  }
}
