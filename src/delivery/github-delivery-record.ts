import { issueProtocolState, issueRecordGeneration, recoverIssueNotices } from '../publication/github-issue-records.js';
import { writeIssue } from '../publication/github-body-write.js';
import { issueReadiness } from '../pr/issue-readiness.js';
import type { prStatus } from '../pr/pr-readiness.js';
import { replaceBodyState, type BodyState } from '../publication/github-body.js';
import { historyProtection } from '../runtime/history-protection.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { github, verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';

const issueBodySchema = z.object({ body: z.string() });

/** Persist canonical delivery evidence with the existing writer and readback guards. */
export function writeDeliveryState(settings: ReadinessConfig, beforeBody: string, update: (state: BodyState, at: string) => boolean, readiness?: (state: BodyState) => ReturnType<typeof prStatus>) {
  return withIssueWriter(settings.repository, settings.issue, () => {
    const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
    const issue = { number: settings.issue, body: beforeBody, html_url: `https://github.com/${settings.repository}/issues/${settings.issue}` };
    const state = issueProtocolState(settings, issue);
    if (!state) throw new VerbRefusal('Delivery evidence requires managed issue metadata; reconcile before retry');
    const at = new Date().toISOString();
    if (!update(state, at)) {
      recoverIssueNotices(settings, issue);
      return;
    }
    state.version++;
    state.updatedAt = at;
    if (issueRecordGeneration(beforeBody)) {
      verifyBodyWriter(settings);
      writeIssue(endpoint, issue, state, settings);
      return;
    }
    const body = replaceBodyState(beforeBody, state, settings.metadataBudgetBytes, readiness ? body => issueReadiness(body, readiness(state)) : undefined, historyProtection(settings, state));
    verifyBodyWriter(settings);
    const read = () => issueBodySchema.parse(github(endpoint)).body;
    if (read() !== beforeBody) throw new VerbRefusal('Issue changed before delivery record; retry deliver');
    github(endpoint, { body });
    if (read() !== body) throw new VerbRefusal('Delivery record readback mismatch; retry deliver');
  });
}
