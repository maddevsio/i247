import { githubGraphqlPages } from '../github/github-graphql-pagination.js';
import { z } from 'zod';
import { nativeConnection, nativeCost, nativeIssueSchema, nativeReference, nativeValueSelection } from './native-schema.js';
import { nativeIssueNode } from './native-pagination.js';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { assertNativeIdentity } from './native-read.js';

const issueFieldValues = nativeIssueSchema.shape.issueFieldValues;
const priorityPageSchema = z.object({ node: z.object({ issueFieldValues }), rateLimit: nativeCost });

const schema = nativeReference.extend({ issueFieldValues });
const priorityInventorySchema = z.object({ repository: z.object({ issues: nativeConnection(schema) }), rateLimit: nativeCost });
const fields = `id number url state issueFieldValues(first:5){nodes{${nativeValueSelection}} pageInfo{hasNextPage endCursor}}`;
export type NativePriorityIssue = z.infer<typeof schema>;

/** Priority-only consumers do not fetch unrelated hierarchy/dependency collections. */
export function readNativePriorities(repository: string) {
  const [owner, name] = repository.split('/');
  const issues = githubGraphqlPages(cursor => {
    const variable = cursor ? ',$cursor:String!' : '';
    const after = cursor ? ',after:$cursor' : '';
    const query = `query($owner:String!,$name:String!${variable}){repository(owner:$owner,name:$name){issues(first:10,states:OPEN${after}){nodes{${fields}} pageInfo{hasNextPage endCursor}}} rateLimit{cost remaining resetAt}}`;
    const response = priorityInventorySchema.parse(githubGraphqlRequest(query, { owner, name, ...(cursor ? { cursor } : {}) }));
    return response.repository.issues;
  });
  const seen = new Set<string>();
  return issues.map(issue => {
    if (seen.has(issue.id) || issue.state !== 'OPEN') throw new VerbRefusal('Native priority inventory changed or duplicated; re-observe');
    seen.add(issue.id);
    return completePriority(repository, issue.number, issue);
  });
}

export function readNativePriorityIssue(repository: string, number: number) {
  return completePriority(repository, number, nativeIssueNode(repository, number, fields, schema));
}

function completePriority(repository: string, number: number, issue: NativePriorityIssue): NativePriorityIssue {
  assertNativeIdentity(repository, number, issue);
  const nodes = githubGraphqlPages(cursor => {
    if (cursor === null) return issue.issueFieldValues;
    const query = `query($id:ID!,$cursor:String!){node(id:$id){... on Issue{issueFieldValues(first:5,after:$cursor){nodes{${nativeValueSelection}} pageInfo{hasNextPage endCursor}}}} rateLimit{cost remaining resetAt}}`;
    const response = priorityPageSchema.parse(githubGraphqlRequest(query, { id: issue.id, cursor }));
    return response.node.issueFieldValues;
  });
  return { ...issue, issueFieldValues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } };
}
