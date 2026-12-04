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
type Storage = { id: number; sealed: boolean };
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
  let storage: Storage = { id: 0, sealed: false };
  const accepted = new Map<string, Comment>();
  for (const comment of trustedComments(settings, issue)) {
    const record = parseCommentRecord(comment.body);
    if (!record || record.generation !== generation) continue;
    if (repositoryAlias(record.issue) !== repositoryAlias(issue)) throw new VerbRefusal('Canonical issue record names another issue');
    if (accepted.has(comment.body)) continue;
    if (record.kind === 'storage') {
      if (state && changesStorage(record, storage)) {
        storage = { id: comment.id, sealed: record.sealed };
        accepted.set(comment.body, comment);
      }
      continue;
    }
    const next: BodyState | null = record.kind === 'checkpoint' ? initialRecordState(state, record, issue)
      : !storage.sealed && state && applyCommentRecord(state, record) || null;
    if (next) { state = next; accepted.set(comment.body, comment); }
  }
  return { state, storage, accepted };
}

function changesStorage(record: Extract<RecordValue, { kind: 'storage' }>, storage: Storage) {
  return record.previous === storage.id && record.sealed !== storage.sealed;
}

/** Freeze a generation before rollback. Replay includes every accepted change before the seal. */
export function setIssueRecordSeal(settings: RecordSettings, issue: string, generation: string, sealed: boolean) {
  const current = readIssueRecords(settings, issue, generation);
  if (current.storage.sealed === sealed) return { ...current, changed: false };
  const record: RecordValue = { kind: 'storage', issue, generation, previous: current.storage.id, sealed };
  return { ...publishIssueRecord(settings, record), changed: true };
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
  requireRecordAdmission(record, previous);
  const posted = commentSchema.parse(JSON.parse(githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit, input: JSON.stringify({ body }),
  })));
  const readback = readIssueRecords(settings, issue, generation);
  if (readback.accepted.get(body)?.id !== posted.id) {
    throw new VerbRefusal('Canonical write failed or uncertain: Issue comment readback mismatch; inspect and explicitly retry');
  }
  return readback;
}

function requireRecordAdmission(record: RecordValue, previous: ReturnType<typeof readIssueRecords>) {
  const { state, storage } = previous;
  if (record.kind === 'change' && storage.sealed) {
    throw new VerbRefusal('Canonical write failed or uncertain: Issue records are sealed for BODY rollback; retry after the storage switch');
  }
  const admissible = record.kind === 'storage' ? state && changesStorage(record, storage)
    : record.kind === 'checkpoint' || state && applyCommentRecord(state, record);
  if (!admissible) throw new VerbRefusal('Issue records changed before submission; inspect and explicitly retry');
}
