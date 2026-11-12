import { issueSchema } from '../src/task-observation.js';
import { pullSchema } from '../src/pr-observation.js';

export const completePage = { pageInfo: { hasNextPage: false } };
export function graphqlIssue(input: unknown) {
  const issue = issueSchema.parse(input);
  return { ...issue, url: issue.html_url, updatedAt: issue.updated_at, state: issue.state.toUpperCase(), labels: { ...completePage, nodes: issue.labels } };
}
export function graphqlPull(input: unknown) {
  const pull = pullSchema.parse(input);
  return { ...pull, url: pull.html_url, state: pull.state.toUpperCase(), isDraft: pull.draft, merged: pull.merged,
    mergeCommit: pull.merge_commit_sha ? { oid: pull.merge_commit_sha } : null, headRefOid: pull.head.sha, headRefName: pull.head.ref ?? 'feature',
    baseRefOid: pull.base?.sha ?? pull.head.sha, baseRefName: pull.base?.ref ?? 'main', author: pull.user,
    mergeable: pull.mergeable === null || pull.mergeable === undefined ? 'UNKNOWN' : pull.mergeable ? 'MERGEABLE' : 'CONFLICTING',
    mergeStateStatus: (pull.mergeable_state ?? 'clean').toUpperCase(), labels: { ...completePage, nodes: pull.labels } };
}
export function boardGraphql(issues: object[], pulls: object[], query: string) {
  const visible = issues.filter(issue => !('pull_request' in issue));
  if (query.includes('pullRequests')) return { repository: {
    issues: { ...completePage, nodes: visible.filter(issue => issueSchema.parse(issue).state === 'open').map(graphqlIssue) },
    findings: { ...completePage, nodes: visible.filter(issue => issueSchema.parse(issue).labels.some(label => label.name === 'finding')).map(graphqlIssue) },
    pullRequests: { ...completePage, nodes: pulls.map(graphqlPull) },
  }, rateLimit: { cost: 1 } };
  const repository: Record<string, unknown> = {};
  for (const match of query.matchAll(/issue(\d+):issue/g)) repository[`issue${match[1]}`] = visible.find(issue => issueSchema.parse(issue).number === Number(match[1])) ? graphqlIssue(visible.find(issue => issueSchema.parse(issue).number === Number(match[1]))) : null;
  for (const match of query.matchAll(/head([a-f0-9]{40}):object/g)) repository[`head${match[1]}`] = { oid: match[1], checkSuites: { ...completePage, nodes: [] } };
  return { repository, rateLimit: { cost: 1 } };
}
