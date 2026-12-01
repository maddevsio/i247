import { sha256DigestSchema } from '../model/sha256-digest.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { imageAttachments } from './task-attachments.js';
import { z } from 'zod';
import { requirementsText } from '../cli/markdown-source.js';
import { readBodyState, requirementsSchema, type BodyState } from '../publication/github-body.js';
import { defaultPolicy, taskLabelEqual } from '../config/policy.js';
import { github, githubPages, type ReadinessConfig } from '../pr/pr-observation.js';
import { intakeStatus } from './intake-approval.js';

const progressSliceLimit = 5;

const reference = z.url();
const base = { schemaVersion: z.literal(1), requestId: z.string().min(1), owner: z.string().min(1), workCycle: z.int().positive() };
const related = { ...base, assignmentRequestId: z.string().min(1) };
const next = { reason: z.string().min(1), next: z.string().min(1), trigger: z.string().min(1) };
const slice = z.object({ issue: githubNumberSchema, phase: z.enum(['not-started', 'implementing', 'blocked', 'reported-complete']), ...next });
const recordSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('assignment'), issue: reference, role: z.string().min(1), requirements: requirementsSchema }),
  z.object({ ...related, kind: z.literal('requirements-reconcile'), requirements: requirementsSchema }),
  z.object({ ...related, kind: z.literal('binding-receipt'), threadId: z.string().min(1), link: z.string().startsWith('t3-thread://') }),
  z.object({ ...related, kind: z.literal('worker-progress'), revision: commitShaSchema, requirementsHash: sha256DigestSchema.optional(), ...next,
    evidence: z.array(reference), slices: z.array(slice).max(progressSliceLimit).refine(values => new Set(values.map(v => v.issue)).size === values.length, 'Duplicate progress slice') }),
]);
const imageFields = { body_html: z.string().nullable().optional(), created_at: z.string().optional(), user: z.object({ login: z.string() }).optional() };
const commentSchema = z.object({ ...imageFields, id: z.number(), body: z.string(), html_url: reference,
  created_at: z.iso.datetime(), user: z.object({ login: z.string() }) });
export const issueSchema = z.object({ ...imageFields, user: z.object({ login: z.string(), node_id: z.string().optional(), type: z.string().optional() }).nullish(),
  number: githubNumberSchema, title: z.string(), body: z.string().nullable(),
  html_url: reference, updated_at: z.iso.datetime(), state: z.enum(['open', 'closed']), labels: z.array(z.object({ name: z.string() })) });

export { requirementsText as issueRequirements };

type SourceRecord = { record: z.infer<typeof recordSchema>; url: string; timestamp: string; id: number };

function bodyRecords(state: BodyState): SourceRecord[] {
  const assignment = state.assignment;
  if (!assignment?.active) return [];
  const relation = { schemaVersion: 1 as const, owner: assignment.owner, workCycle: assignment.workCycle, assignmentRequestId: assignment.id };
  const records: SourceRecord[] = [{ record: { schemaVersion: 1, kind: 'assignment', requestId: assignment.id,
    issue: state.issue, owner: assignment.owner, workCycle: assignment.workCycle, role: assignment.role, requirements: state.requirements },
    url: assignment.reference, timestamp: assignment.at, id: 0 },
  { record: { ...relation, kind: 'requirements-reconcile', requestId: `body-${state.version}-requirements`, requirements: state.requirements },
    url: state.issue, timestamp: state.updatedAt, id: 1 }];
  if (state.binding) records.push({ record: { ...relation, kind: 'binding-receipt', requestId: `body-${state.version}-binding`, ...state.binding },
    url: state.binding.reference, timestamp: assignment.at, id: 2 });
  if (state.progress) records.push({ record: { ...relation, kind: 'worker-progress', requestId: `body-${state.version}-progress`,
    revision: state.progress.sha, requirementsHash: state.progress.requirementsHash, reason: state.progress.reason, next: state.progress.next, trigger: state.progress.trigger,
    evidence: state.progress.evidence, slices: state.progress.slices }, url: state.issue, timestamp: state.progress.at, id: 3 });
  return records;
}

/** Project list observations without fetching legacy comment history. */
export function taskFromIssue(issue: z.infer<typeof issueSchema>) {
  const metadata = readBodyState(issue.body ?? '', issue.html_url);
  if (metadata) return { issue, records: bodyRecords(metadata), metadata, source: 'managed-body' as const };
  return { issue, records: [], metadata: null, source: 'legacy-comments-read-only' as const };
}

/** Read bounded, authored source records. Generated headers/labels are never assignment evidence. */
export function observeTask(config: ReadinessConfig, number: number, attachments = false, workflowState = false) {
  const endpoint = `repos/${config.repository}/issues/${number}`;
  const issue = issueSchema.parse(github(endpoint, undefined, attachments));
  if (issue.number !== number) throw new Error('GitHub returned a different issue');
  const metadata = workflowState ? null : readBodyState(issue.body ?? '', issue.html_url, config.taskSections);
  const comments = (!workflowState && !metadata) || attachments ? githubPages(`${endpoint}/comments`, commentSchema, attachments) : [];
  const images = attachments ? imageAttachments(issue, comments) : [];
  if (workflowState) return { issue, records: [], metadata, images, source: 'workflow-sqlite' as const };
  if (metadata) return { issue, records: bodyRecords(metadata), metadata, images, source: 'managed-body' as const };
  return { issue, records: authoredCommentRecords(comments, config.bodyWriter), metadata: null, images, source: 'legacy-comments-read-only' as const };
}

function authoredCommentRecords(comments: z.infer<typeof commentSchema>[], writer: string) {
  const records: SourceRecord[] = [];
  for (const comment of comments) {
    if (comment.user.login !== writer) continue;
    const marker = /<!-- project-24-7:(assignment|requirements-reconcile|binding-receipt|worker-progress):v1 -->/g;
    const matches = [...comment.body.matchAll(marker)];
    if (matches.length === 0) continue;
    const json = comment.body.match(/```json\n([\s\S]*?)\n```/);
    if (matches.length !== 1 || !json) throw new Error(`Malformed canonical record ${comment.html_url}; unknown`);
    const record = recordSchema.parse(JSON.parse(json[1]));
    if (record.kind !== matches[0][1]) throw new Error(`Canonical marker/kind mismatch ${comment.html_url}`);
    records.push({ record, url: comment.html_url, timestamp: comment.created_at, id: comment.id });
  }
  return records.sort((a, b) => a.id - b.id);
}
export type TaskObservation = Omit<ReturnType<typeof observeTask>, 'images'> & { taskSections?: string[]; images?: ReturnType<typeof imageAttachments> };

export function observeTaskIntake(config: ReadinessConfig, issue: TaskObservation['issue']) {
  const label = config.policy?.taskReadyLabel ?? defaultPolicy.taskReadyLabel;
  return intakeStatus(config, { number: issue.number, body: issue.body ?? '' }, label, issue.labels.some(current => taskLabelEqual(current.name, label)));
}
