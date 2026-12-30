import { repositoryAlias } from '../github/repository-alias.js';
import { nativeIssueNode } from './pagination.js';
import { z } from 'zod';
import { githubGraphqlRequest } from '../github/graphql.js';
import { nativeValueSelection, nativeCost, nativeIssueSchema, type NativeIssue } from './schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubGraphqlPages } from '../github/graphql-pagination.js';

const reference = 'id number url state';
const value = nativeValueSelection;
const connections = { blockedBy: reference, blocking: reference, subIssues: reference, issueFieldValues: value };
const relationPage = nativeIssueSchema.shape.blockedBy;
const relationResponses = {
  blockedBy: z.object({ node: z.object({ blockedBy: relationPage }), rateLimit: nativeCost }).transform(response => response.node.blockedBy),
  blocking: z.object({ node: z.object({ blocking: relationPage }), rateLimit: nativeCost }).transform(response => response.node.blocking),
  subIssues: z.object({ node: z.object({ subIssues: relationPage }), rateLimit: nativeCost }).transform(response => response.node.subIssues),
  issueFieldValues: z.object({ node: z.object({ issueFieldValues: nativeIssueSchema.shape.issueFieldValues }), rateLimit: nativeCost }).transform(response => response.node.issueFieldValues),
};
const page = 'pageInfo { hasNextPage endCursor }';
export const nativeIssueSelection = `${reference} parent { ${reference} } issueType { id name } ` + Object.entries(connections).map(([key, fields]) => `${key}(first:5) { nodes { ${fields} } ${page} }`).join(' ');

type AdmissionObservation = { explainAdmission: boolean };

/** Assignment reads stay strict. Admission diagnostics may retain a partial dependency page. */
export function completeNativeIssue(issue: NativeIssue, options?: AdmissionObservation): NativeIssue {
  for (const key of Object.keys(connections) as (keyof typeof connections)[]) {
    try {
      const nodes = nativeConnectionNodes(issue, key);
      issue = nativeIssueSchema.parse({ ...issue, [key]: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } });
    } catch (error) {
      if (key !== 'blockedBy' || !options?.explainAdmission || !issue.blockedBy.pageInfo.hasNextPage) throw error;
    }
  }
  validateRelationCollections(issue);
  return issue;
}

function nativeConnectionNodes(issue: NativeIssue, key: keyof typeof connections) {
  return githubGraphqlPages<unknown>(cursor => {
    if (cursor === null) return issue[key];
    const query = `query($id:ID!,$cursor:String!){node(id:$id){... on Issue{${key}(first:5,after:$cursor){nodes{${connections[key]}} ${page}}}} rateLimit{cost remaining resetAt}}`;
    return relationResponses[key].parse(githubGraphqlRequest(query, { id: issue.id, cursor }));
  });
}

export function readNativeIssue(repository: string, number: number, options?: AdmissionObservation) {
  const issue = nativeIssueNode(repository, number, nativeIssueSelection, nativeIssueSchema);
  assertNativeIdentity(repository, number, issue);
  return completeNativeIssue(issue, options);
}

export function nativeDependencies(issue: NativeIssue) {
  return { complete: !issue.blockedBy.pageInfo.hasNextPage, items: issue.blockedBy.nodes.map(item => ({ number: item.number, state: item.state === 'CLOSED' ? 'closed' as const : 'open' as const, reference: item.url, satisfied: item.state === 'CLOSED' })) };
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
