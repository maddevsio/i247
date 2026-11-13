export const boardIssueFields = `number title body url updatedAt state labels(first:20){pageInfo{hasNextPage} nodes{name}}`;
export const boardQuery = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
 issues(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage} nodes{${boardIssueFields}}}
 findings:issues(first:100,labels:["finding"],orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage} nodes{${boardIssueFields}}}
 pullRequests(first:100,states:OPEN){pageInfo{hasNextPage} nodes{number body url state isDraft merged mergeCommit{oid}
 headRefOid headRefName baseRefOid baseRefName author{login} mergeable mergeStateStatus
 labels(first:20){pageInfo{hasNextPage} nodes{name}}}}
 } rateLimit{cost remaining resetAt}}`;

export const boardSuiteFields = `oid checkSuites(first:5){pageInfo{hasNextPage} nodes{
 app{slug} status conclusion createdAt updatedAt
 workflowRun{url event runAttempt createdAt updatedAt file{path} workflow{name}}
 checkRuns(first:10){pageInfo{hasNextPage} nodes{name status conclusion startedAt completedAt detailsUrl url}}
}}`;
