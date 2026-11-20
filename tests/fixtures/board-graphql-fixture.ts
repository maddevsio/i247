import { nativeTaskFixture, nativeRate } from './native-fixture.js';
import { candidateSha, nativeCiEvidence } from './fixture.js';
import { issueSchema } from '../../src/task/task-observation.js';
import { pullSchema } from '../../src/pr/pr-observation.js';

export const completePage = { pageInfo: { hasNextPage: false } };
export function graphqlIssue(input: unknown) {
  const issue = issueSchema.parse(input);
  return { ...((input as { native?: ReturnType<typeof nativeTaskFixture> }).native ?? nativeTaskFixture(issue.number)), ...issue, url: issue.html_url, updatedAt: issue.updated_at, state: issue.state.toUpperCase(), labels: { ...completePage, nodes: issue.labels } };
}
export function graphqlMergeability(mergeable: boolean | null | undefined): string {
  if (mergeable == null) return 'UNKNOWN';
  return mergeable ? 'MERGEABLE' : 'CONFLICTING';
}

export function graphqlPull(input: unknown) {
  const pull = pullSchema.parse(input);
  return { id: `pull-${pull.number}`, ...pull, url: pull.html_url, state: pull.state.toUpperCase(), isDraft: pull.draft, merged: pull.merged,
    mergeCommit: pull.merge_commit_sha ? { oid: pull.merge_commit_sha } : null, headRefOid: pull.head.sha, headRefName: pull.head.ref ?? 'feature',
    baseRefOid: pull.base?.sha ?? pull.head.sha, baseRefName: pull.base?.ref ?? 'main', author: pull.user,
    mergeable: graphqlMergeability(pull.mergeable),
    mergeStateStatus: (pull.mergeable_state ?? 'clean').toUpperCase(), labels: { ...completePage, nodes: pull.labels } };
}
export function boardGraphql(issues: object[], pulls: object[], query: string) {
  const visible = issues.filter(issue => !('pull_request' in issue));
  const single = /(?<![a-zA-Z0-9])issue\(number:(\d+)\)/.exec(query);
  if (single) { const issue = visible.find(issue => issueSchema.parse(issue).number === Number(single[1])); return { repository: { issue: issue ? graphqlIssue(issue) : null }, rateLimit: nativeRate }; }
  if (query.includes('pullRequests')) return { repository: {
    issues: { ...completePage, nodes: visible.filter(issue => issueSchema.parse(issue).state === 'open').map(graphqlIssue) },
    findings: { ...completePage, nodes: visible.filter(issue => issueSchema.parse(issue).labels.some(label => label.name === 'finding')).map(graphqlIssue) },
    pullRequests: { ...completePage, nodes: pulls.map(graphqlPull) },
  }, rateLimit: { cost: 11 } };
  const repository: Record<string, unknown> = {};
  for (const match of query.matchAll(/issue(\d+):issue/g)) repository[`issue${match[1]}`] = visible.find(issue => issueSchema.parse(issue).number === Number(match[1])) ? graphqlIssue(visible.find(issue => issueSchema.parse(issue).number === Number(match[1]))) : null;
  for (const match of query.matchAll(/head([a-f0-9]{40}):object/g)) repository[`head${match[1]}`] = { oid: match[1], checkSuites: { ...completePage, nodes: [] } };
  return { repository, rateLimit: { cost: 1 } };
}

export function graphqlHead() {
  const native = nativeCiEvidence();
  const run = native.run!;
  const suite = { app: { slug: 'github-actions' }, status: run.status.toUpperCase(), conclusion: run.conclusion!.toUpperCase(), createdAt: run.created_at, updatedAt: run.updated_at,
    workflowRun: { url: run.html_url, event: run.event, runAttempt: run.run_attempt, createdAt: run.created_at, updatedAt: run.updated_at, file: { path: run.path }, workflow: { name: 'Check' } },
    checkRuns: { ...completePage, nodes: native.jobs.map(job => ({ name: job.name, status: job.status.toUpperCase(), conclusion: job.conclusion?.toUpperCase() ?? null, startedAt: job.started_at, completedAt: job.completed_at, detailsUrl: job.html_url, url: job.html_url })) } };
  return { oid: candidateSha, checkSuites: { ...completePage, nodes: [suite] } };
}
