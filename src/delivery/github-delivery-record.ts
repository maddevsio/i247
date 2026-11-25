import { issueReadiness } from '../pr/issue-readiness.js';
import type { prStatus } from '../pr/pr-readiness.js';
import { readBodyState, replaceBodyState, type BodyState } from '../publication/github-body.js';
import { historyProtection } from '../runtime/history-protection.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { github, verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';

const deliveryIssueSchema = z.object({ state: z.string(), body: z.string() });

export function observeDeliveryIssue(settings: ReadinessConfig) {
  return deliveryIssueSchema.parse(github(`repos/${settings.repository}/issues/${settings.issue}`));
}

/** Persist canonical delivery evidence with the existing writer and readback guards. */
export function writeDeliveryState(settings: ReadinessConfig, beforeBody: string, update: (state: BodyState, at: string) => boolean, readiness?: (state: BodyState) => ReturnType<typeof prStatus>) {
  return withIssueWriter(settings.repository, settings.issue, () => {
    const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
    const state = readBodyState(beforeBody, `https://github.com/${settings.repository}/issues/${settings.issue}`);
    if (!state) throw new VerbRefusal('Delivery evidence requires managed issue metadata; reconcile before retry');
    const at = new Date().toISOString();
    if (!update(state, at)) return;
    state.version++;
    state.updatedAt = at;
    const body = replaceBodyState(beforeBody, state, settings.metadataBudgetBytes, readiness ? body => issueReadiness(body, readiness(state)) : undefined, historyProtection(settings, state));
    verifyBodyWriter(settings);
    if (observeDeliveryIssue(settings).body !== beforeBody) throw new VerbRefusal('Issue changed before delivery record; retry deliver');
    github(endpoint, { body });
    const observed = observeDeliveryIssue(settings);
    if (observed.body !== body) throw new VerbRefusal('Delivery record readback mismatch; retry deliver');
    return observed;
  });
}
