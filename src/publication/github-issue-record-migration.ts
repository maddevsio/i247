import type { Actor } from '../config/authorization.js';
import { isDeepStrictEqual } from 'node:util';
import { authorize } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { unmanagedIssueText } from '../cli/markdown-source.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { github, readinessForIssue, verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import { issueResponse } from '../task/github-update-input.js';
import { readBodyState, replaceBodyState } from './github-body.js';
import { checkpointRecord, commentState } from './github-comment-record.js';
import { issueProtocolState, issueRecordAnchor, issueRecordGeneration, publishIssueCheckpoint, setIssueRecordSeal } from './github-issue-records.js';
import { digest, requirements } from './github-requirements.js';
import { withIssueWriter } from './issue-writer.js';

type Mode = 'comments' | 'body';

export function migrateIssueRecords(config: FactoryConfig, actor: Actor, issue: number, mode: Mode) {
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'task.edit');
  if (!config.githubReadiness) throw new VerbRefusal('Project has no configured GitHub repository');
  const settings = readinessForIssue(config.githubReadiness, issue);
  return withIssueWriter(settings.repository, issue, () => migrate(settings, mode));
}

function migrate(settings: ReadinessConfig, mode: Mode) {
  verifyBodyWriter(settings);
  const url = `https://github.com/${settings.repository}/issues/${settings.issue}`;
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
  const read = () => {
    const issue = issueResponse.parse(github(endpoint));
    requireGithubIdentity('issue number', issue.number, settings.issue);
    requireGithubIdentity('issue URL', issue.html_url, url);
    return issue;
  };
  const before = read();
  const generation = issueRecordGeneration(before.body);
  let state = issueProtocolState(settings, before);
  if (!state || state.schemaVersion !== 1) throw new VerbRefusal('Migration requires supported canonical issue records');
  if (generation && mode === 'comments') {
    const { changed } = setIssueRecordSeal(settings, url, generation, false);
    return { issue: settings.issue, mode, changed };
  }
  if (!generation && mode === 'body') return { issue: settings.issue, mode, changed: false };
  const source = unmanagedIssueText(before.body).trimStart();
  const accepted = requirements(source, settings.taskSections);
  if (generation) {
    legacyBody(settings, structuredClone(state), accepted, source);
    state = setIssueRecordSeal(settings, url, generation, true).state!;
  }
  const body = generation ? legacyBody(settings, state, accepted, source) : commentBody(settings, state, source, before);
  if (read().body !== before.body) throw new VerbRefusal('Issue changed during migration; inspect and retry');
  github(endpoint, { body });
  const after = read();
  const actual = mode === 'comments' ? issueProtocolState(settings, after) : readBodyState(after.body, url, settings.taskSections);
  if (after.body !== body || !actual || !isDeepStrictEqual(commentState(actual), commentState(state))) {
    throw new VerbRefusal('Issue record migration readback mismatch; inspect and retry');
  }
  return { issue: settings.issue, mode, changed: true };
}

function commentBody(settings: ReadinessConfig, state: NonNullable<ReturnType<typeof readBodyState>>, source: string, before: { body: string; html_url: string }) {
  const generation = digest([before.body, state.version]);
  // A pending task-new stores issue 0 before GitHub allocates the real issue number.
  if (state.issue.endsWith('/0')) state.issue = before.html_url;
  const record = checkpointRecord(state, generation);
  publishIssueCheckpoint(settings, record);
  return `${issueRecordAnchor(generation)}\n${source}`;
}

function legacyBody(settings: ReadinessConfig, state: NonNullable<ReturnType<typeof readBodyState>>, accepted: ReturnType<typeof requirements>, source: string) {
  if (state.requirements.hash !== accepted.hash) {
    throw new VerbRefusal('Accepted requirements text unavailable for BODY rollback; reconcile explicitly first');
  }
  state.requirements.snapshot = accepted.snapshot;
  state.version++;
  state.updatedAt = new Date().toISOString();
  return replaceBodyState(source, state, settings.metadataBudgetBytes);
}
