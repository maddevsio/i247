import { nativeCatalog } from '../native/native-catalog.js';
import { commandPhase } from '../cli/command-progress.js';
import * as aliases from '../github/repository-alias.js';
import { z } from 'zod';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { githubConnection } from '../github/github-graphql-pagination.js';
import * as query from './board-query.js';
import * as schema from './board-graphql-schema.js';
import { boardPages, completeBoardLabels } from './board-pagination.js';
import { completeNativeIssue, assertNativeIdentity } from '../native/native-read.js';
import { boardMergeObservations } from './board-merge-observation.js';
import { boardCi } from './board-ci.js';
import type { FactoryConfig } from '../config/config.js';

const repositorySchema = z.object({ repository: z.object({ issues: githubConnection(schema.boardIssueSource), findings: githubConnection(schema.boardIssueSource), pullRequests: githubConnection(schema.boardPullSource) }) });

/** Bulk issue/PR pages carry native metadata; only candidate heads get workflow evidence. */
export function observeBoard(project: FactoryConfig['projects'][string]) {
  commandPhase('board inventory');
  const settings = project.githubReadiness!;
  const [owner, name] = settings.repository.split('/');
  const payload = githubGraphqlRequest(query.boardQuery, { owner, name });
  const { repository } = repositorySchema.parse(payload);
  const catalog = nativeCatalog(settings.repository, Object.hasOwn(payload as object, 'organization') ? payload : undefined);
  const pages = (key: 'issues' | 'findings', args: string) => boardPages(settings.repository, key,
    `${key === 'findings' ? 'findings:' : ''}issues(first:100,${args},after:$cursor){nodes{${query.boardIssueFields}} pageInfo{hasNextPage endCursor}}`, schema.boardIssueSource, repository[key]);
  const rows = [...pages('issues', 'states:OPEN,orderBy:{field:CREATED_AT,direction:DESC}'), ...pages('findings', 'labels:["finding"],orderBy:{field:CREATED_AT,direction:DESC}')];
  const issues = [...new Map(rows.map(issue => [issue.id, issue])).values()].filter(issue => issue.number !== project.handover?.issue).map(issue => {
    assertNativeIdentity(settings.repository, issue.number, issue);
    return schema.boardIssue.parse({ ...issue, ...completeNativeIssue(issue), labels: completeBoardLabels(issue.id, issue.labels) });
  });
  const pulls = boardPages(settings.repository, 'pullRequests', `pullRequests(first:100,states:OPEN,after:$cursor){nodes{${query.boardPullFields}} pageInfo{hasNextPage endCursor}}`, schema.boardPullSource, repository.pullRequests)
    .map(pull => schema.boardPull.parse({ ...pull, labels: completeBoardLabels(pull.id, pull.labels) }));
  commandPhase('board CI');
  const candidates = pulls.filter(pull => issues.some(issue => issue.state === 'open' && (aliases.repositoryUrls(issue.body ?? '').includes(aliases.repositoryAlias(pull.html_url))
    || aliases.closesIssue(pull.body ?? '', settings.repository, issue.number))));
  const heads = settings.taskDefaults!.outcomes.some(row => row.source === 'ci') ? [...new Set(candidates.map(pull => pull.head.sha))] : [];
  const ciByHead = new Map<string, ReturnType<typeof boardCi>>();
  if (heads.length && settings.delivery.freshness !== 'head-contains-base') {
    for (const [key, value] of boardMergeObservations(settings, candidates)) ciByHead.set(key, value);
  } else if (heads.length) {
    const fields = heads.map(sha => `head${sha}:object(oid:"${sha}"){...on Commit{${query.boardSuiteFields}}}`);
    const data = z.object({ repository: z.record(z.string(), z.unknown()) }).parse(githubGraphqlRequest(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(' ')}} rateLimit{cost remaining resetAt}}`, { owner, name })).repository;
    for (const sha of heads) ciByHead.set(sha, boardCi(settings, sha, data[`head${sha}`]));
  }
  commandPhase('board projection');
  return { issues, pulls, ciByHead, catalog };
}
