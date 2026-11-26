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
import { rethrowGithubRateLimit } from '../github/github-process.js';
import { ciSnapshot } from '../ci/ci.js';
import { boardCi as observeBoardCi } from './board-ci.js';
import type { FactoryConfig } from '../config/config.js';



const legacyIssueSource = z.object({ number: z.number(), title: z.string(), body: z.string().nullable(), updatedAt: z.string(), labels: schema.boardLabels });
const nativeIssueConnection = githubConnection(schema.boardIssueSource);
const legacyIssueConnection = githubConnection(legacyIssueSource);
const boardPullConnection = githubConnection(schema.boardPullSource);
const boardPage = z.object({ repository: z.object({ issues: z.unknown(), pullRequests: boardPullConnection }) });
const boardHeadsSchema = z.object({ repository: z.record(z.string(), z.unknown()) });

/** Bulk issue/PR pages carry native metadata; only candidate heads get workflow evidence. */
export function observeBoard(project: FactoryConfig) {
  commandPhase('board inventory');
  const settings = project.githubReadiness!;
  const [owner, name] = settings.repository.split('/');
  const fields = taskFieldsDriver(project);
  const issueFields = `${fields.issueSelection} title body updatedAt labels(first:20){pageInfo{hasNextPage endCursor} nodes{name}}`;
  const parseIssues = (value: unknown) => {
    if (project.tasks.driver === 'native') return nativeIssueConnection.parse(value);
    const page = legacyIssueConnection.parse(value);
    const nodes = page.nodes.map(row => ({ ...row, ...fields.readIssue(settings.repository, row.number) }));
    return { ...page, nodes };
  };
  const selectedQuery = query.boardQuery.replace(taskFieldsDriver().catalogSelection, fields.catalogSelection).replaceAll(query.boardIssueFields, issueFields);
  const payload: unknown = observeGraphql(selectedQuery, { owner, name });
  const { repository } = boardPage.parse(payload);
  const firstIssues = parseIssues(repository.issues);
  const catalog = taskFieldsDriver(project).catalog(settings.repository, Object.hasOwn(payload as object, 'organization') ? payload : undefined);
  const rows = pagination.boardPages(settings.repository, 'issues',
    `issues(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:DESC},after:$cursor){nodes{${issueFields}} pageInfo{hasNextPage endCursor}}`, parseIssues, firstIssues);
  const issues = [...new Map(rows.map(issue => [issue.id, issue])).values()].map(issue => {
    taskFieldsDriver(project).assertIdentity(settings.repository, issue.number, issue);
    return schema.boardIssue.parse({ ...issue, ...taskFieldsDriver(project).completeIssue(issue), labels: pagination.completeBoardLabels(issue.id, issue.labels) });
  });
  const pulls = pagination.boardPages(settings.repository, 'pullRequests', `pullRequests(first:100,states:OPEN,after:$cursor){nodes{${query.boardPullFields}} pageInfo{hasNextPage endCursor}}`, boardPullConnection.parse, repository.pullRequests)
    .map(pull => schema.boardPull.parse({ ...pull, labels: pagination.completeBoardLabels(pull.id, pull.labels) }));
  commandPhase('board CI');
  const candidates = pulls.filter(pull => issues.some(issue => issue.state === 'open' && (aliases.repositoryUrls(issue.body ?? '').includes(aliases.repositoryAlias(pull.html_url))
    || aliases.closesIssue(pull.body ?? '', settings.repository, issue.number))));
  const heads = settings.taskDefaults!.outcomes.some(row => row.source === 'ci') ? [...new Set(candidates.map(pull => pull.head.sha))] : [];
  const ciByHead = new Map<string, ReturnType<typeof observeBoardCi>>();
  if (heads.length && settings.delivery.freshness !== 'head-contains-base') {
    for (const [key, value] of boardMergeObservations(settings, candidates, project.id)) ciByHead.set(key, value);
  } else if (heads.length) {
    const fields = heads.map(sha => `head${sha}:object(oid:"${sha}"){...on Commit{${query.boardHeadFields}}}`);
    const data = boardHeadsSchema.parse(observeGraphql(`query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(' ')}} rateLimit{cost remaining resetAt}}`, { owner, name })).repository;
    for (const sha of heads) {
      try {
        ciByHead.set(sha, observeBoardCi(settings, sha, data[`head${sha}`]));
      } catch (error) {
        rethrowGithubRateLimit(error);
        // Recover only this head through the paginated Actions reader.
        ciByHead.set(sha, ciSnapshot(settings, { sha }));
      }
    }
  }
  commandPhase('board projection');
  return { issues, pulls, ciByHead, catalog };
}
