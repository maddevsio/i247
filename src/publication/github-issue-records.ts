import { z } from 'zod';
import { markdownLines } from '../cli/markdown-source.js';
import { assertBodyBudget, githubBodyByteLimit } from '../github/body-budget.js';
import { githubExec } from '../github/github-process.js';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../github/transport-limits.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages, verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import { readBodyState, type BodyState } from './github-body.js';
import { applyCommentRecord, checkpointParts, combineCheckpointParts, parseCommentRecord, renderCommentRecord } from './github-comment-record.js';
import { observedRequirements } from './github-requirements.js';

const anchorPrefix = '<!-- project-24-7:issue-records:';
const commentSchema = z.object({ id: z.number(), body: z.string(), html_url: z.url(), user: z.object({ login: z.string() }) });
type Issue = { body: string | null; html_url: string };
type RecordSettings = Pick<ReadinessConfig, 'repository' | 'bodyWriter' | 'taskSections'>;
type RecordValue = NonNullable<ReturnType<typeof parseCommentRecord>>;
type Comment = z.infer<typeof commentSchema>;
type Storage = { id: number; sealed: boolean };
type Notice = { comment: Comment; message: string };
const issueObservations = new WeakMap<Issue, { state: BodyState; notices: Notice[] }>();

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
  if (observed) return structuredClone(observed.state);
  const { state, notices } = readIssueRecords(settings, issue.html_url, generation);
  if (!state) throw new VerbRefusal('Canonical issue record checkpoint unavailable');
  const current = observedRequirements(body, settings.taskSections);
  if (current?.hash === state.requirements.hash) state.requirements.snapshot = current.snapshot;
  issueObservations.set(issue, { state: structuredClone(state), notices });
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
  const notices: Notice[] = [];
  const parts = new Map<string, Map<number, string>>();
  for (const { comment, record, key } of generationRecords(settings, issue, generation)) {
    if (accepted.has(key)) continue;
    if (record.kind === 'storage') {
      if (state && changesStorage(record, storage)) {
        storage = { id: comment.id, sealed: record.sealed };
        accepted.set(key, comment);
      }
      continue;
    }
    if (record.kind === 'checkpoint-part') {
      if (state) throw new VerbRefusal('Conflicting canonical issue record checkpoint');
      const checkpoint = readCheckpointPart(parts, record);
      if (checkpoint) state = initialRecordState(state, checkpoint, issue);
      accepted.set(key, comment);
      continue;
    }
    const next: BodyState | null = record.kind === 'checkpoint' ? initialRecordState(state, record, issue)
      : !storage.sealed && state && applyCommentRecord(state, record) || null;
    if (!next) continue;
    state = next;
    accepted.set(key, comment);
    const notice = pendingNotice(comment, record, key);
    if (notice) notices.push(notice);
  }
  return { state, storage, accepted, notices };
}

function* generationRecords(settings: RecordSettings, issue: string, generation: string) {
  for (const comment of trustedComments(settings, issue)) {
    const record = parseCommentRecord(comment.body);
    if (!record || record.generation !== generation) continue;
    if (repositoryAlias(record.issue) !== repositoryAlias(issue)) throw new VerbRefusal('Canonical issue record names another issue');
    yield { comment, record, key: marker(comment.body) };
  }
}

function pendingNotice(comment: Comment, record: RecordValue, key: string): Notice | undefined {
  if (record.kind === 'change' && record.notice && comment.body !== visibleNotice(record.notice, key)) return { comment, message: record.notice };
}

function readCheckpointPart(parts: Map<string, Map<number, string>>, record: Extract<RecordValue, { kind: 'checkpoint-part' }>) {
  const key = `${record.hash}/${record.total}`;
  const received = parts.get(key) ?? new Map<number, string>();
  if (record.index >= record.total || received.has(record.index)) throw new VerbRefusal('Invalid canonical checkpoint part index');
  received.set(record.index, record.data);
  parts.set(key, received);
  if (received.size === record.total) {
    return combineCheckpointParts(Array.from({ length: record.total }, (_, index) => received.get(index)!), record);
  }
  return null;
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

export function publishIssueCheckpoint(settings: RecordSettings, record: Extract<RecordValue, { kind: 'checkpoint' }>) {
  const body = renderCommentRecord(record, '');
  if (Buffer.byteLength(body) <= githubBodyByteLimit) {
    publishIssueRecord(settings, record);
    return;
  }
  for (const part of checkpointParts(record, body)) publishIssueRecord(settings, part);
}

export function publishIssueRecord(settings: RecordSettings, record: RecordValue, message = '') {
  const pending = record.kind === 'change' && message ? { ...record, notice: message } : record;
  const { issue, generation } = record;
  const endpoint = issueRecordEndpoint(settings, issue);
  const body = renderCommentRecord(pending, '');
  assertBodyBudget(body, githubBodyByteLimit);
  const previous = readIssueRecords(settings, issue, generation);
  if (previous.state && previous.state.schemaVersion !== 1) throw new VerbRefusal('metadata written by a newer factory; update the runtime');
  if (previous.accepted.has(body)) {
    revealIssueNotices(settings, previous.notices);
    return previous;
  }
  requireRecordAdmission(record, previous);
  const posted = sendIssueComment(endpoint, 'POST', body);
  const readback = readIssueRecords(settings, issue, generation);
  if (readback.accepted.get(body)?.id !== posted.id) {
    throw new VerbRefusal('Canonical write failed or uncertain: Issue comment readback mismatch; inspect and explicitly retry');
  }
  revealIssueNotices(settings, readback.notices);
  return readback;
}

function marker(body: string) { return body.split('\n').at(-1)!; }
function visibleNotice(message: string, key: string) { return `${message}\n\n${key}`; }

/** Retry only accepted notices on a writer route. Projected state remains read-only. */
export function recoverIssueNotices(settings: ReadinessConfig, issue: Issue) {
  const observed = issueObservations.get(issue);
  if (observed?.state.schemaVersion !== 1 || !observed.notices.length) return;
  verifyBodyWriter(settings);
  revealIssueNotices(settings, observed.notices);
}

function revealIssueNotices(settings: RecordSettings, notices: Notice[]) {
  for (const { comment, message } of notices) {
    const endpoint = `repos/${settings.repository}/issues/comments/${comment.id}`;
    const body = visibleNotice(message, marker(comment.body));
    assertBodyBudget(body, githubBodyByteLimit);
    const confirmed = sendIssueComment(endpoint, 'PATCH', body);
    if (confirmed.id !== comment.id || confirmed.body !== body) throw new VerbRefusal('Issue notice readback mismatch; retry the same command');
  }
  notices.length = 0;
}

function sendIssueComment(endpoint: string, method: 'POST' | 'PATCH', body: string) {
  return commentSchema.parse(JSON.parse(githubExec('gh', ['api', endpoint, '--method', method, '--input', '-'], {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit, input: JSON.stringify({ body }),
  })));
}

function requireRecordAdmission(record: RecordValue, previous: ReturnType<typeof readIssueRecords>) {
  const { state, storage } = previous;
  if (record.kind === 'change' && storage.sealed) {
    throw new VerbRefusal('Canonical write failed or uncertain: Issue records are sealed for BODY rollback; retry after the storage switch');
  }
  let admissible = !state;
  if (record.kind === 'storage') admissible = Boolean(state && changesStorage(record, storage));
  if (record.kind === 'change') admissible = Boolean(state && applyCommentRecord(state, record));
  if (!admissible) throw new VerbRefusal('Issue records changed before submission; inspect and explicitly retry');
}
