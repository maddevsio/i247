import { commandPhase } from '../platform/command-progress.js';
import * as aliases from '../github/repository-alias.js';
import { z } from 'zod';
import { githubGraphqlRequest as observeGraphql } from '../github/github-graphql.js';
import { githubConnection } from '../github/github-graphql-pagination.js';
import * as query from './board-query.js';
import * as schema from './board-graphql-schema.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import * as pagination from './board-pagination.js';
import { boardMergeObservations } from './board-merge-observation.js';
import { boardCi as observeBoardCi } from './board-ci.js';
import type { FactoryConfig } from '../config/config.js';



/** Bulk issue/PR pages carry native metadata; only candidate heads get workflow evidence. */
export function observeBoard(project: FactoryConfig['projects'][string]) {
  commandPhase('board inventory');
  const settings = project.githubReadiness!;
  const [owner, name] = settings.repository.split('/');
  const fields = taskFieldsDriver(project);
  const issueFields = `${fields.issueSelection} title body updatedAt labels(first:20){pageInfo{hasNextPage endCursor} nodes{name}}`;
  const source = project.tasks.driver === 'native' ? schema.boardIssueSource : z.object({ number: z.number(), title: z.string(), body: z.string().nullable(), updatedAt: z.string(), labels: schema.boardLabels }).transform(row => ({ ...row, ...fields.readIssue(settings.repository, row.number) }));
  const repositorySchema = z.object({ repository: z.object({ issues: githubConnection(source), findings: githubConnection(source), pullRequests: githubConnection(schema.boardPullSource) }) });
  const selectedQuery = query.boardQuery.replace(taskFieldsDriver().catalogSelection, fields.catalogSelection).replaceAll(query.boardIssueFields, issueFields);
  const payload = observeGraphql(selectedQuery, { owner, name });
  const { repository } = repositorySchema.parse(payload);
  const catalog = taskFieldsDriver(project).catalog(settings.repository, Object.hasOwn(payload as object, 'organization') ? payload : undefined);
  const pages = (key: 'issues' | 'findings', args: string) => pagination.boardPages(settings.repository, key,
    `${key === 'findings' ? 'findings:' : ''}issues(first:100,${args},after:$cursor){nodes{${issueFields}} pageInfo{hasNextPage endCursor}}`, source, repository[key]);
  const rows = [...pages('issues', 'states:OPEN,orderBy:{field:CREATED_AT,direction:DESC}'), ...pages('findings', 'labels:["finding"],orderBy:{field:CREATED_AT,direction:DESC}')];
  const issues = [...new Map(rows.map(issue => [issue.id, issue])).values()].filter(issue => issue.number !== project.handover?.issue).map(issue => {
    taskFieldsDriver(project).assertIdentity(settings.repository, issue.number, issue);
    return schema.boardIssue.parse({ ...issue, ...taskFieldsDriver(project).completeIssue(issue), labels: pagination.completeBoardLabels(issue.id, issue.labels) });
  });
  const pulls = pagination.boardPages(settings.repository, 'pullRequests', `pullRequests(first:100,states:OPEN,after:$cursor){nodes{${query.boardPullFields}} pageInfo{hasNextPage endCursor}}`, schema.boardPullSource, repository.pullRequests)
    .map(pull => schema.boardPull.parse({ ...pull, labels: pagination.completeBoardLabels(pull.id, pull.labels) }));
  commandPhase('board CI');
  const candidates = pulls.filter(pull => issues.some(issue => issue.state === 'open' && (aliases.repositoryUrls(issue.body ?? '').includes(aliases.repositoryAlias(pull.html_url))
    || aliases.closesIssue(pull.body ?? '', settings.repository, issue.number))));
  const heads = settings.taskDefaults!.outcomes.some(row => row.source === 'ci') ? [...new Set(candidates.map(pull => pull.head.sha))] : [];
  const ciByHead = new Map<string, ReturnType<typeof observeBoardCi>>();
  if (heads.length && settings.delivery.freshness !== 'head-contains-base') {
    for (const [key, value] of boardMergeObservations(settings, candidates)) ciByHead.set(key, value);
  } else if (heads.length) {
    const fields = heads.map(sha => `head${sha}:object(oid:"${sha}"){...on Commit{${query.boardSuiteFields}}}`);
    const data = z.object({ repository: z.record(z.string(), z.unknown()) }).parse(observeGraphql(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(' ')}} rateLimit{cost remaining resetAt}}`, { owner, name })).repository;
    for (const sha of heads) ciByHead.set(sha, observeBoardCi(settings, sha, data[`head${sha}`]));
  }
  commandPhase('board projection');
  return { issues, pulls, ciByHead, catalog };
}
