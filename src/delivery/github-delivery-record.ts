import { issueProtocolState } from '../publication/github-issue-records.js';
import { writeIssue } from '../publication/github-body-write.js';
import { type BodyState } from '../publication/github-body.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import { verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Persist delivery evidence with the same version and description guards as other tasks. */
export function writeDeliveryState(settings: ReadinessConfig, beforeBody: string, update: (state: BodyState, at: string) => boolean) {
  return withIssueWriter(settings.repository, settings.issue, () => {
    const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
    const issue = { number: settings.issue, body: beforeBody, html_url: `https://github.com/${settings.repository}/issues/${settings.issue}` };
    const state = issueProtocolState(settings, issue);
    if (!state) throw new VerbRefusal('Delivery requires an actionable task record');
    const at = new Date().toISOString();
    if (!update(state, at)) return state;
    state.version++;
    state.updatedAt = at;
    verifyBodyWriter(settings);
    writeIssue(endpoint, issue, state, settings);
    return state;
  });
}
