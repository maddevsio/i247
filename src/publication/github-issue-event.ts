import { requireIssueOwnership } from '../task/cooperative-ownership.js';
import { appLogin } from '../github/accounting.js';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { maskComments } from '../cli/markdown-source.js';
import { assertBodyBudget } from '../github/body-budget.js';
import { githubExec } from '../github/process.js';
import { githubReadTimeoutMs, githubRichResponseByteLimit } from '../github/transport-limits.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { sha256DigestSchema } from '../model/sha256-digest.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages, type ReadinessConfig } from '../pr/observation.js';
import { withIssueWriter } from './issue-writer.js';

const prefix = '<!-- i247:event ';
const suffix = ' -->';
const identifier = z.string().min(1);
const base = { v: z.literal(1), id: identifier };
const revision = z.strictObject({ sha256: sha256DigestSchema, editId: identifier.optional() });
const candidate = { pr: githubNumberSchema, head: commitShaSchema };
const decision = z.union([
  z.strictObject({ commentId: githubNumberSchema, editId: identifier.optional() }),
  z.strictObject({ reviewId: githubNumberSchema }),
]);
const eventSchema = z.discriminatedUnion('event', [
  z.strictObject({ ...base, event: z.literal('assigned'), data: z.strictObject({ owner: identifier, revision }) }),
  z.strictObject({ ...base, event: z.literal('released'), data: z.strictObject({ assignmentEventId: identifier }) }),
  z.strictObject({ ...base, event: z.literal('reconciled'), data: z.strictObject({ from: revision, to: revision }) }),
  z.strictObject({ ...base, event: z.literal('ready_for_review'), data: z.strictObject(candidate) }),
  z.strictObject({ ...base, event: z.enum(['approved', 'changes_requested']), data: z.strictObject({ ...candidate, decision }) }),
  z.strictObject({ ...base, event: z.literal('blocked'), data: z.strictObject({ ...candidate, decision }).optional() }),
  z.strictObject({ ...base, event: z.literal('delivered'), data: z.strictObject({ pr: githubNumberSchema }) }),
]);

export type IssueEvent = z.infer<typeof eventSchema>;

const commentSchema = z.object({
  body: z.string(), html_url: z.url(), id: githubNumberSchema, user: z.object({ login: identifier }),
});

export function parseIssueEvent(body: string): IssueEvent | null {
  const line = body.slice(body.lastIndexOf('\n') + 1);
  if (!line.startsWith(prefix)) return null;
  if (!line.endsWith(suffix)) throw new VerbRefusal('Malformed i247 Issue event marker');
  return eventSchema.parse(JSON.parse(line.slice(prefix.length, -suffix.length)));
}

export function publishIssueEvent(settings: Pick<ReadinessConfig, 'repository' | 'issue' | 'bodyWriter' | 'policy'>, event: IssueEvent, markdown: string) {
  if (!maskComments(markdown).trim() || markdown.includes(prefix)) throw new VerbRefusal('Issue events require visible Markdown and one final event marker');
  const { v, event: kind, id, data } = eventSchema.parse(event);
  const payload = JSON.stringify({ v, event: kind, id, data }).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
  const body = `${markdown.trimEnd()}\n\n${prefix}${payload}${suffix}`;
  assertBodyBudget(body);
  return withIssueWriter(settings.repository, settings.issue, () => postIssueEvent(settings, event, body));
}

function postIssueEvent(settings: Pick<ReadinessConfig, 'repository' | 'issue' | 'bodyWriter' | 'policy'>, event: IssueEvent, body: string) {
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}/comments`;
  const find = () => findIssueEvent(endpoint, appLogin() ?? settings.bodyWriter, event);
  const already = find();
  if (already) return already.html_url;
  if (settings.policy?.labelPrefix) requireIssueOwnership(settings.policy, settings.repository, settings.issue);
  const posted = commentSchema.parse(JSON.parse(githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
    encoding: 'utf8', timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit, input: JSON.stringify({ body }),
  })));
  const confirmed = find();
  if (confirmed?.id !== posted.id || confirmed.body !== body) throw new VerbRefusal('Issue event readback mismatch; inspect and retry the same command');
  return confirmed.html_url;
}

function findIssueEvent(endpoint: string, writer: string, event: IssueEvent) {
  const found = githubPages(endpoint, commentSchema).filter(comment => comment.user.login.toLowerCase() === writer.toLowerCase()
    && parseIssueEvent(comment.body)?.id === event.id);
  if (found.length > 1 || (found.length === 1 && !isDeepStrictEqual(parseIssueEvent(found[0].body), event))) {
    throw new VerbRefusal('Conflicting Issue event readback; inspect before retrying');
  }
  return found[0];
}
