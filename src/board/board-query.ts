import { nativeCatalogSelection } from '../native/native-catalog.js';
import { nativeIssueSelection } from '../native/native-read.js';

export const boardIssueFields = `${nativeIssueSelection} title body updatedAt labels(first:20){pageInfo{hasNextPage endCursor} nodes{name}}`;
export const boardPullFields = `id number body url state isDraft merged mergeCommit{oid}
 headRefOid headRefName baseRefOid baseRefName author{login} mergeable mergeStateStatus
 labels(first:20){pageInfo{hasNextPage endCursor} nodes{name}}`;
export const boardQuery = `query($owner:String!,$name:String!){${nativeCatalogSelection} repository(owner:$owner,name:$name){
 issues(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{${boardIssueFields}}}
 findings:issues(first:100,labels:["finding"],orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{${boardIssueFields}}}
 pullRequests(first:100,states:OPEN){pageInfo{hasNextPage endCursor} nodes{${boardPullFields}}}
 } rateLimit{cost remaining resetAt}}`;

export const boardSuiteFields = `oid checkSuites(first:5){pageInfo{hasNextPage} nodes{
 app{slug} status conclusion createdAt updatedAt
 workflowRun{url event runAttempt createdAt updatedAt file{path} workflow{name}}
 checkRuns(first:10){pageInfo{hasNextPage} nodes{name status conclusion startedAt completedAt detailsUrl url}}
}}`;
