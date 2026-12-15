import { api, github, pages } from './github.ts';
import type { Change } from './notes.ts';
import { repository } from './version.ts';

type Pull = {
  number: number;
  title: string;
  html_url: string;
  merged_at: string | null;
  merge_commit_sha: string;
  user: { login: string } | null;
  base: { ref: string };
  body: string | null;
};
type Issue = Change['issues'][number];
type RestIssue = { number: number; html_url: string; user: Issue['author']; pull_request?: unknown };

const linkedIssuesQuery = `query($number:Int!, $endCursor:String) {
  repository(owner:"maddevsio", name:"i247") {
    pullRequest(number:$number) {
      closingIssuesReferences(first:100, after:$endCursor) {
        nodes { number url author { login } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;
const issueNodes = '.data.repository.pullRequest.closingIssuesReferences.nodes[] | @json';

function linkedIssues(pr: Pull) {
  const results = github('api', 'graphql', '--hostname', 'github.com', '--paginate',
    '-f', `query=${linkedIssuesQuery}`, '-F', `number=${pr.number}`, '--jq', issueNodes);
  const issues = new Map<string, Issue>();
  for (const line of results.split('\n').filter(Boolean)) {
    const issue = JSON.parse(line) as Issue;
    issues.set(issue.url, issue);
  }
  const references = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)([1-9]\d*)\b/giu;
  for (const match of (pr.body ?? '').matchAll(references)) {
    const repo = (match[1] ?? match[2] ?? repository).toLowerCase();
    const url = `https://github.com/${repo}/issues/${match[3]}`;
    if (issues.has(url)) continue;
    const path = `issues/${match[3]}`;
    const issue = repo === repository ? api<RestIssue>(path)
      : JSON.parse(github('api', '--hostname', 'github.com', `repos/${repo}/${path}`)) as RestIssue;
    if (!issue.pull_request) {
      issues.set(url, { number: issue.number, url: issue.html_url, author: issue.user });
    }
  }
  return [...issues.values()];
}

function migrationText(body: string) {
  const note = /^## Notes[ \t]*\r?\n\s*Migration: ([^\r\n]+)/mu.exec(body)?.[1].trim();
  const text = note ?? /^##[ \t]+(?:Incompatible changes and migration|Migration)[ \t]*\r?\n([\s\S]*?)(?=^#{1,2}[ \t]|(?![\s\S]))/imu
    .exec(body)?.[1].trim();
  if (!text || /^none\.?$/iu.test(text)) return undefined;
  return text.replace(/\r?\n/gu, '\n  ');
}

export function releaseChanges(commits: string[]): Change[] {
  const changes = new Map<number, Change>();
  for (const sha of commits) {
    const pulls = pages<Pull>(`commits/${sha}/pulls?per_page=100`);
    for (const pr of pulls) {
      if (!pr.merged_at || pr.merge_commit_sha !== sha || pr.base.ref !== 'dev' || changes.has(pr.number)) continue;
      changes.set(pr.number, {
        title: pr.title, number: pr.number, url: pr.html_url, sha, author: pr.user?.login,
        issues: linkedIssues(pr), migration: migrationText(pr.body ?? ''),
      });
    }
  }
  return [...changes.values()];
}
