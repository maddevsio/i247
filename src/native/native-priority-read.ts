import { githubGraphqlPages } from '../github/github-graphql-pagination.js';
import { z } from 'zod';
import { nativeConnection, nativeCost, nativeFieldValue, nativeReference, nativeValueSelection } from './native-schema.js';
import { nativeIssueNode, nativeIssuePages } from './native-pagination.js';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { assertNativeIdentity } from './native-read.js';

const priorityPageSchema = z.object({ node: z.object({ issueFieldValues: nativeConnection(nativeFieldValue) }), rateLimit: nativeCost });

const schema = nativeReference.extend({ issueFieldValues: nativeConnection(nativeFieldValue) });
const fields = `id number url state issueFieldValues(first:5){nodes{${nativeValueSelection}} pageInfo{hasNextPage endCursor}}`;
export type NativePriorityIssue = z.infer<typeof schema>;

/** Priority-only consumers do not fetch unrelated hierarchy/dependency collections. */
export function readNativePriorities(repository: string) {
  const issues = nativeIssuePages(repository, fields, schema);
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
