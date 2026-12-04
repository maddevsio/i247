import { githubNumberSchema } from '../model/github-number.js';
import { imageAttachments } from './task-attachments.js';
import { z } from 'zod';
import { requirementsText } from '../cli/markdown-source.js';
import { type BodyState } from '../publication/github-body.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { github, githubPages, type ReadinessConfig } from '../pr/pr-observation.js';

type RecordBase = { schemaVersion: 1; requestId: string; owner: string; workCycle: number };
type RelatedRecord = RecordBase & { assignmentRequestId: string };
type Progress = NonNullable<BodyState['progress']>;
type TaskRecord =
  | RecordBase & { kind: 'assignment'; issue: string; role: string; requirements: BodyState['requirements'] }
  | RelatedRecord & { kind: 'requirements-reconcile'; requirements: BodyState['requirements'] }
  | RelatedRecord & { kind: 'binding-receipt'; threadId: string; link: string }
  | RelatedRecord & Pick<Progress, 'reason' | 'next' | 'trigger' | 'evidence' | 'slices' | 'requirementsHash'> & { kind: 'worker-progress'; revision: string };

const reference = z.url();
const imageFields = { body_html: z.string().nullable().optional(), created_at: z.string().optional(), user: z.object({ login: z.string() }).optional() };
const commentSchema = z.object({ ...imageFields, id: z.number(), body: z.string(), html_url: reference,
  created_at: z.iso.datetime(), user: z.object({ login: z.string() }) });
export const issueSchema = z.object({ ...imageFields, number: githubNumberSchema, title: z.string(), body: z.string().nullable(),
  html_url: reference, updated_at: z.iso.datetime(), state: z.enum(['open', 'closed']), labels: z.array(z.object({ name: z.string() })) });

export { requirementsText as issueRequirements };

type SourceRecord = { record: TaskRecord; url: string; timestamp: string; id: number };

function installationRecords(state: BodyState): SourceRecord[] {
  const assignment = state.assignment;
  if (!assignment?.active) return [];
  const relation = { schemaVersion: 1 as const, owner: assignment.owner, workCycle: assignment.workCycle, assignmentRequestId: assignment.id };
  const records: SourceRecord[] = [{ record: { schemaVersion: 1, kind: 'assignment', requestId: assignment.id,
    issue: state.issue, owner: assignment.owner, workCycle: assignment.workCycle, role: assignment.role, requirements: state.requirements },
    url: assignment.reference, timestamp: assignment.at, id: 0 },
  { record: { ...relation, kind: 'requirements-reconcile', requestId: `installation-${state.version}-requirements`, requirements: state.requirements },
    url: state.issue, timestamp: state.updatedAt, id: 1 }];
  if (state.binding) records.push({ record: { ...relation, kind: 'binding-receipt', requestId: `installation-${state.version}-binding`, ...state.binding },
    url: state.binding.reference, timestamp: assignment.at, id: 2 });
  if (state.progress) records.push({ record: { ...relation, kind: 'worker-progress', requestId: `installation-${state.version}-progress`,
    revision: state.progress.sha, requirementsHash: state.progress.requirementsHash, reason: state.progress.reason, next: state.progress.next, trigger: state.progress.trigger,
    evidence: state.progress.evidence, slices: state.progress.slices }, url: state.issue, timestamp: state.progress.at, id: 3 });
  return records;
}

/** Project a list view from the same actionable state as task-status. */
export function taskFromIssue(issue: z.infer<typeof issueSchema>, config?: Pick<ReadinessConfig, 'repository' | 'bodyWriter' | 'taskSections' | 'installation'>) {
  const metadata = issueProtocolState(config ?? {}, issue);
  return { issue, records: metadata ? installationRecords(metadata) : [], metadata, source: metadata ? 'installation' as const : 'unmanaged' as const };
}

/** Attachment reads never supply ownership or decision authority. */
export function observeTask(config: ReadinessConfig, number: number, attachments = false) {
  const endpoint = `repos/${config.repository}/issues/${number}`;
  const issue = issueSchema.parse(github(endpoint, undefined, attachments));
  if (issue.number !== number) throw new Error('GitHub returned a different issue');
  const images = attachments ? imageAttachments(issue, githubPages(`${endpoint}/comments`, commentSchema, true)) : [];
  return { ...taskFromIssue(issue, config), images };
}

export type TaskObservation = Omit<ReturnType<typeof observeTask>, 'images'> & { taskSections?: string[]; readRequirementsHash?: () => string | null; images?: ReturnType<typeof imageAttachments> };
