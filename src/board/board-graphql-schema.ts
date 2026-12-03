import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { z } from 'zod';
import { issueSchema } from '../task/task-observation.js';
import { pullSchema } from '../pr/pr-observation.js';
import { githubConnection } from '../github/github-graphql-pagination.js';

export const boardLabels = githubConnection(z.object({ name: z.string() }));
export const boardIssueSource = taskFieldsDriver().issueSchema.extend({ title: z.string(), body: z.string().nullable(), updatedAt: z.string(), labels: boardLabels });
export const boardIssue = boardIssueSource.transform(row => ({ ...issueSchema.parse({ ...row, html_url: row.url, updated_at: row.updatedAt, state: row.state.toLowerCase(), labels: row.labels.nodes }), native: taskFieldsDriver().issueSchema.parse(row) }));

const mergeStates: Record<string, string> = { DIRTY: 'dirty', UNKNOWN: 'unknown', BEHIND: 'behind', CLEAN: 'clean', BLOCKED: 'blocked', UNSTABLE: 'unstable', HAS_HOOKS: 'has_hooks', DRAFT: 'draft' };
export const boardPullSource = z.object({ id: z.string(), number: z.number(), body: z.string().nullable(), url: z.string(), state: z.enum(['OPEN', 'CLOSED', 'MERGED']), isDraft: z.boolean(), merged: z.boolean(),
  mergeCommit: z.object({ oid: z.string() }).nullable(), headRefOid: z.string(), headRefName: z.string(), baseRefOid: z.string(), baseRefName: z.string(),
  author: z.object({ login: z.string() }), mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']), mergeStateStatus: z.string(), labels: boardLabels,
});
export const boardPull = boardPullSource.transform(row => pullSchema.parse({ number: row.number, body: row.body, html_url: row.url, state: row.state === 'MERGED' ? 'closed' : row.state.toLowerCase(), draft: row.isDraft, merged: row.merged,
  merge_commit_sha: row.mergeCommit?.oid ?? null, head: { sha: row.headRefOid, ref: row.headRefName }, base: { sha: row.baseRefOid, ref: row.baseRefName }, user: row.author,
  labels: row.labels.nodes, mergeable: row.mergeable === 'UNKNOWN' ? null : row.mergeable === 'MERGEABLE', mergeable_state: mergeStates[row.mergeStateStatus] ?? 'unknown',
}));
