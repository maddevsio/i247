import { repositoryAlias } from './repository-alias.js';
import { nativeIssuePages, nativeIssueNode } from './native-pagination.js';
import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import { nativeValueSelection, nativeConnection, nativeCost, nativeIssueSchema, nativeReference, nativeFieldValue, type NativeIssue } from './native-schema.js';
import { VerbRefusal } from './verb-refusal.js';
import { githubGraphqlPages } from './github-graphql-pagination.js';

const reference = 'id number url state';
const value = nativeValueSelection;
const connections = { blockedBy: reference, blocking: reference, subIssues: reference, issueFieldValues: value };
const page = 'pageInfo { hasNextPage endCursor }';
export const nativeIssueSelection = `${reference} parent { ${reference} } issueType { id name } ` + Object.entries(connections).map(([key, fields]) => `${key}(first:5) { nodes { ${fields} } ${page} }`).join(' ');

/** Query completeness is explicit. A bad cursor or partial object never becomes an empty relation. */
export function completeNativeIssue(issue: NativeIssue): NativeIssue {
  for (const key of Object.keys(connections) as (keyof typeof connections)[]) {
    const nodes = githubGraphqlPages<unknown>(cursor => {
      if (cursor === null) return issue[key];
      const query = `query($id:ID!,$cursor:String!){node(id:$id){... on Issue{${key}(first:5,after:$cursor){nodes{${connections[key]}} ${page}}}} rateLimit{cost remaining resetAt}}`;
      const schema = key === 'issueFieldValues' ? nativeConnection(nativeFieldValue) : nativeConnection(nativeReference);
      const result = z.object({ node: z.object({ [key]: schema }), rateLimit: nativeCost }).parse(githubGraphqlRequest(query, { id: issue.id, cursor }));
      return result.node[key];
    });
    issue = nativeIssueSchema.parse({ ...issue, [key]: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } });
  }
  validateRelationCollections(issue);
  return issue;
}

export function readNativeIssue(repository: string, number: number) {
  const issue = nativeIssueNode(repository, number, nativeIssueSelection, nativeIssueSchema);
  assertNativeIdentity(repository, number, issue);
  return completeNativeIssue(issue);
}

/** Bounded shallow pages; closed dependencies remain available to callers. */
export function readNativeIssues(repository: string, openOnly = false) {
  const issues = nativeIssuePages(repository, nativeIssueSelection, nativeIssueSchema, openOnly);
  const ids = new Set<string>();
  return issues.map(issue => {
    assertNativeIdentity(repository, issue.number, issue);
    if (ids.has(issue.id) || openOnly && issue.state !== 'OPEN') throw new VerbRefusal('Native issue inventory changed or duplicated; re-observe');
    ids.add(issue.id);
    return completeNativeIssue(issue);
  });
}

export function nativeDependencies(issue: NativeIssue) {
  return { complete: true, items: issue.blockedBy.nodes.map(item => ({ number: item.number, state: item.state === 'CLOSED' ? 'closed' as const : 'open' as const, reference: item.url, satisfied: item.state === 'CLOSED' })) };
}

export function nativePriority(issue: Pick<NativeIssue, 'issueFieldValues'>, fieldId?: string): string | null {
  const values = issue.issueFieldValues.nodes.filter(field => field.field?.name === 'Priority');
  if (fieldId && issue.issueFieldValues.nodes.some(value => value.field?.name === 'Priority' && value.field.id !== fieldId || value.field?.id === fieldId && value.field.name !== 'Priority')) throw new VerbRefusal('Native Priority field identity mismatch');
  if (values.length > 1 || values.some(field => field.__typename !== 'IssueFieldSingleSelectValue' || !field.optionId || !field.value)) throw new VerbRefusal('Native Priority value is ambiguous or invalid');
  return values[0]?.value ?? null;
}

export function assertNativeIdentity(repository: string, number: number, issue: Pick<NativeIssue, 'number' | 'url'>) {
  if (issue.number !== number || !nativeInRepository(repository, issue)) throw new VerbRefusal('Native issue identity mismatch');
}

function validateRelationCollections(issue: NativeIssue) {
  for (const relation of [issue.blockedBy, issue.blocking, issue.subIssues]) {
    if (new Set(relation.nodes.map(node => node.id)).size !== relation.nodes.length) throw new VerbRefusal('Native relation collection duplicated; re-observe');
  }
}

export function nativeInRepository(repository: string, issue: Pick<NativeIssue, 'number' | 'url'>) {
  return repositoryAlias(issue.url).toLowerCase() === repositoryAlias(`https://github.com/${repository}/issues/${issue.number}`).toLowerCase();
}
