import { requireIssueOwnership } from '../task/cooperative-ownership.js';
import { bodyStateSchema, type BodyState } from './github-body.js';
import { boundHistory } from './github-history.js';
import { issueResponse, type IssueResponse } from '../task/github-update-input.js';
import { historyProtection } from '../runtime/history-protection.js';
import { github, observePull, type ReadinessConfig } from '../pr/observation.js';
import type { PublicationObservations } from '../pr/status.js';
import { supersedePublications } from './state.js';
import { saveIssueFacts } from './installation-issue-state.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function writeIssue(endpoint: string, before: IssueResponse, state: BodyState, settings: ReadinessConfig, observations?: PublicationObservations, resultBody?: string) {
  const pull = observations?.candidate?.pull;
  supersedePublications(settings, state, pull ? number => number === pull.number ? pull : observePull(settings, number) : undefined, before.body);
  const protection = historyProtection(settings, state, pull);
  boundHistory(state, undefined, protection.heads, false, protection.carried);
  const preflight = issueResponse.parse(github(endpoint));
  if (preflight.body !== before.body || preflight.number !== before.number || preflight.html_url !== before.html_url) {
    throw new VerbRefusal('Issue changed before write: issue body; reconcile and explicitly retry');
  }
  if (settings.policy?.labelPrefix) requireIssueOwnership(settings.policy, settings.repository, settings.issue);
  saveIssueFacts(bodyStateSchema.parse(state), state.version - 1, settings.installation, resultBody);
  if (observations) observations.issue = preflight;
  return preflight;
}
