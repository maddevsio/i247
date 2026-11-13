import { z } from 'zod';
import { issueSchema } from './task-observation.js';
import { pullSchema } from './pr-observation.js';

const pageInfo = z.object({ hasNextPage: z.literal(false) });
export const boardLabels = z.object({ pageInfo, nodes: z.array(z.object({ name: z.string() })) });
export function boardConnection<T extends z.ZodType>(node: T) { return z.object({ pageInfo, nodes: z.array(node) }); }

export const boardIssue = z.object({ number: z.number(), title: z.string(), body: z.string().nullable(), url: z.string(), updatedAt: z.string(), state: z.enum(['OPEN', 'CLOSED']), labels: boardLabels })
  .transform(row => issueSchema.parse({ ...row, html_url: row.url, updated_at: row.updatedAt, state: row.state.toLowerCase(), labels: row.labels.nodes }));

const mergeStates: Record<string, string> = { DIRTY: 'dirty', UNKNOWN: 'unknown', BEHIND: 'behind', CLEAN: 'clean', BLOCKED: 'blocked', UNSTABLE: 'unstable', HAS_HOOKS: 'has_hooks', DRAFT: 'draft' };
export const boardPull = z.object({ number: z.number(), body: z.string().nullable(), url: z.string(), state: z.enum(['OPEN', 'CLOSED']), isDraft: z.boolean(), merged: z.boolean(),
  mergeCommit: z.object({ oid: z.string() }).nullable(), headRefOid: z.string(), headRefName: z.string(), baseRefOid: z.string(), baseRefName: z.string(),
  author: z.object({ login: z.string() }), mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']), mergeStateStatus: z.string(), labels: boardLabels,
}).transform(row => pullSchema.parse({ number: row.number, body: row.body, html_url: row.url, state: row.state.toLowerCase(), draft: row.isDraft, merged: row.merged,
  merge_commit_sha: row.mergeCommit?.oid ?? null, head: { sha: row.headRefOid, ref: row.headRefName }, base: { sha: row.baseRefOid, ref: row.baseRefName }, user: row.author,
  labels: row.labels.nodes, mergeable: row.mergeable === 'UNKNOWN' ? null : row.mergeable === 'MERGEABLE', mergeable_state: mergeStates[row.mergeStateStatus] ?? 'unknown',
}));
