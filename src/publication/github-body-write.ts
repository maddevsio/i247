import { prStatus } from '../pr/pr-readiness.js';
import { bodyStateSchema, readBodyState, type BodyState } from './github-body.js';
import { issueBody } from '../task/github-execution-view.js';
import { boundHistory } from './github-history.js';
import type { IssueResponse } from '../task/github-update-input.js';
import { issueResponse } from '../task/github-update-input.js';
import { historyProtection } from '../runtime/history-protection.js';
import { withIssueWriter } from './issue-writer.js';
import { github, observePull, type ReadinessConfig } from '../pr/pr-observation.js';
import type { PublicationObservations } from '../pr/pr-status.js';
import { supersedePublications } from './publication-state.js';
import { issueProtocolState, issueRecordGeneration, publishIssueRecord } from './github-issue-records.js';
import { transitionRecord } from './github-comment-record.js';
import { issueRecordMessage } from './github-issue-record-message.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function writeIssue(endpoint: string, before: IssueResponse, state: BodyState, settings: ReadinessConfig, observations?: PublicationObservations, readiness?: ReturnType<typeof prStatus>) {
  const pull = observations?.candidate?.pull;
  supersedePublications(settings, state, pull ? number => number === pull.number ? pull : observePull(settings, number) : undefined, before.body);
  const protection = historyProtection(settings, state, pull);
  boundHistory(state, undefined, protection.heads, false, protection.carried);
  const generation = issueRecordGeneration(before.body);
  if (generation) return writeComments(endpoint, before, state, settings, generation, observations);
  const candidate = observations?.candidate;
  const status = readiness ?? (candidate ? prStatus(settings, { ...candidate, metadata: state }, observations.ci.get(candidate.pull.head.sha)) : undefined);
  const body = issueBody(before, bodyStateSchema.parse(state), settings, protection, status);
  return withIssueWriter(settings.repository, settings.issue, () => {
  const preflight = issueResponse.parse(github(endpoint));
  if (JSON.stringify(preflight) !== JSON.stringify(before)) throw new Error(`Issue changed before write: ${readBodyState(preflight.body, preflight.html_url)?.version !== readBodyState(before.body, before.html_url)?.version ? 'issue metadata version' : 'issue body'}; reconcile and explicitly retry`);
  github(endpoint, { body });
  const readback = issueResponse.parse(github(endpoint));
  if (readback.body !== body) throw new Error('BODY readback mismatch; outcome uncertain, inspect before explicit retry');
  if (observations) observations.issue = readback;
  return readback;
  });
}

function writeComments(endpoint: string, before: IssueResponse, state: BodyState, settings: ReadinessConfig, generation: string, observations?: PublicationObservations) {
  const read = () => {
    const issue = issueResponse.parse(github(endpoint));
    if (issueRecordGeneration(issue.body) !== generation) {
      throw new VerbRefusal('Canonical write failed or uncertain: Issue record storage changed; inspect and explicitly retry');
    }
    return issue;
  };
  const current = issueProtocolState(settings, before)!;
  if (current.schemaVersion !== 1) throw new VerbRefusal('metadata written by a newer factory; update the runtime');
  const message = issueRecordMessage(settings, current, state);
  const record = transitionRecord(current, state, generation);
  read();
  if (record) publishIssueRecord(settings, record, message);
  const readback = read();
  if (observations) observations.issue = readback;
  return readback;
}
