import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import * as query from './board-query.js';
import * as schema from './board-graphql-schema.js';
import { parseDependencies } from './task-dependencies.js';
import { boardCi } from './board-ci.js';
import type { FactoryConfig } from './config.js';

const repositorySchema = z.object({ repository: z.object({ issues: schema.boardConnection(schema.boardIssue), findings: schema.boardConnection(schema.boardIssue), pullRequests: schema.boardConnection(schema.boardPull) }) });

/** Two shallow bulk observations; only candidate heads get workflow evidence. */
export function observeBoard(project: FactoryConfig['projects'][string]) {
  const settings = project.githubReadiness!;
  const [owner, name] = settings.repository.split('/');
  const { repository } = repositorySchema.parse(githubGraphqlRequest(query.boardQuery, { owner, name }));
  const issues = [...new Map([...repository.issues.nodes, ...repository.findings.nodes].map(issue => [issue.number, issue])).values()];
  const pulls = repository.pullRequests.nodes;
  const known = new Set(issues.map(issue => issue.number));
  const dependencies = [...new Set(issues.flatMap(issue => parseDependencies(issue.body ?? '') ?? []))].filter(number => !known.has(number));
  const candidates = pulls.filter(pull => issues.some(issue => issue.state === 'open' && (issue.body?.includes(pull.html_url)
    || new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+(?:https://github\\.com/${settings.repository}/issues/|#)${issue.number}\\b`, 'i').test(pull.body ?? ''))));
  const heads = settings.taskDefaults!.outcomes.some(row => row.source === 'ci') ? [...new Set(candidates.map(pull => pull.head.sha))] : [];
  const fields = [...dependencies.map(number => `issue${number}:issue(number:${number}){${query.boardIssueFields}}`), ...heads.map(sha => `head${sha}:object(oid:"${sha}"){...on Commit{${query.boardSuiteFields}}}`)];
  const ciByHead = new Map<string, ReturnType<typeof boardCi>>();
  if (fields.length) {
    const data = z.object({ repository: z.record(z.string(), z.unknown()) }).parse(githubGraphqlRequest(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(' ')}} rateLimit{cost remaining resetAt}}`, { owner, name })).repository;
    for (const number of dependencies) {
      const issue = data[`issue${number}`];
      if (issue) issues.push(schema.boardIssue.parse(issue));
    }
    for (const sha of heads) ciByHead.set(sha, boardCi(settings, sha, data[`head${sha}`]));
  }
  return { issues, pulls, ciByHead };
}
