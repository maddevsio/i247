import { z } from 'zod';
import { markdownLines } from '../cli/markdown-source.js';
import { assertBodyBudget, githubBodyByteLimit } from '../github/body-budget.js';
import { githubExec } from '../github/github-process.js';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../github/transport-limits.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages, type ReadinessConfig } from '../pr/pr-observation.js';
import { readBodyState, type BodyState } from './github-body.js';
import { applyCommentRecord, parseCommentRecord, renderCommentRecord } from './github-comment-record.js';
import { requirements } from './github-requirements.js';

const anchorPrefix = '<!-- project-24-7:issue-records:';
const commentSchema = z.object({ id: z.number(), body: z.string(), html_url: z.url(), user: z.object({ login: z.string() }) });
type Issue = { body: string | null; html_url: string };
type RecordSettings = Pick<ReadinessConfig, 'repository' | 'bodyWriter' | 'taskSections'>;
type RecordValue = NonNullable<ReturnType<typeof parseCommentRecord>>;
type Comment = z.infer<typeof commentSchema>;
const issueObservations = new WeakMap<Issue, BodyState>();

export function issueRecordAnchor(generation: string) {
  return `${anchorPrefix}v1 ${generation} -->`;
}

export function issueRecordGeneration(body: string) {
  const anchors = markdownLines(body).filter(item => !item.code && item.line.startsWith(anchorPrefix));
  if (!anchors.length) return null;
  const match = /^v1 ([a-f\d]{64}) -->\r?$/.exec(anchors[0].line.slice(anchorPrefix.length));
  if (!match || anchors.length !== 1) throw new VerbRefusal('Malformed or duplicate issue record anchors');
  return match[1];
}

export function issueProtocolState(settings: RecordSettings, issue: Issue) {
  const body = issue.body ?? '';
  const generation = issueRecordGeneration(body);
  if (!generation) return readBodyState(body, issue.html_url, settings.taskSections);
  const observed = issueObservations.get(issue);
  if (observed) return structuredClone(observed);
  const state = storedIssueRecordState(settings, issue.html_url, generation);
  const current = requirements(body, settings.taskSections);
  if (current.hash === state.requirements.hash) state.requirements.snapshot = current.snapshot;
  issueObservations.set(issue, structuredClone(state));
  return state;
}

export function storedIssueRecordState(settings: RecordSettings, issue: string, generation: string) {
  const { state } = readIssueRecords(settings, issue, generation);
  if (!state) throw new VerbRefusal('Canonical issue record checkpoint unavailable');
  return state;
}

function issueRecordEndpoint(settings: RecordSettings, issue: string) {
  const alias = repositoryAlias(issue);
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/.exec(alias);
  if (!match || match[1].toLowerCase() !== repositoryAlias(settings.repository).toLowerCase()) throw new VerbRefusal('Issue record identity mismatch');
  return `repos/${settings.repository}/issues/${match[2]}/comments`;
}

function trustedComments(settings: RecordSettings, issue: string) {
  return githubPages(issueRecordEndpoint(settings, issue), commentSchema)
    .filter(comment => comment.user.login.toLowerCase() === settings.bodyWriter.toLowerCase())
    .sort((first, second) => first.id - second.id);
}

function readIssueRecords(settings: RecordSettings, issue: string, generation: string) {
  let state: BodyState | null = null;
  const accepted = new Map<string, Comment>();
  for (const comment of trustedComments(settings, issue)) {
    const record = parseCommentRecord(comment.body);
    if (!record || record.generation !== generation) continue;
    if (repositoryAlias(record.issue) !== repositoryAlias(issue)) throw new VerbRefusal('Canonical issue record names another issue');
    if (accepted.has(comment.body)) continue;
    const next: BodyState | null = record.kind === 'checkpoint' ? initialRecordState(state, record, issue) : state && applyCommentRecord(state, record);
    if (next) { state = next; accepted.set(comment.body, comment); }
  }
  return { state, accepted };
}

function initialRecordState(prior: BodyState | null, record: Extract<RecordValue, { kind: 'checkpoint' }>, issue: string) {
  if (prior || repositoryAlias(record.state.issue) !== repositoryAlias(issue)) throw new VerbRefusal('Conflicting canonical issue record checkpoint');
  return record.state;
}

export function publishIssueRecord(settings: RecordSettings, record: RecordValue, message = '') {
  const { issue, generation } = record;
  const endpoint = issueRecordEndpoint(settings, issue);
  const body = renderCommentRecord(record, message);
  assertBodyBudget(body, githubBodyByteLimit);
  const previous = readIssueRecords(settings, issue, generation);
  if (previous.accepted.has(body)) return previous;
  if (record.kind === 'change' && (!previous.state || !applyCommentRecord(previous.state, record))) {
    throw new VerbRefusal('Issue records changed before submission; inspect and explicitly retry');
  }
  const posted = commentSchema.parse(JSON.parse(githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit, input: JSON.stringify({ body }),
  })));
  const readback = readIssueRecords(settings, issue, generation);
  if (readback.accepted.get(body)?.id !== posted.id) {
    throw new VerbRefusal('Canonical write failed or uncertain: Issue comment readback mismatch; inspect and explicitly retry');
  }
  return readback;
}
