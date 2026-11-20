import { githubGraphqlPages } from '../github/github-graphql-pagination.js';
import { z } from 'zod';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { nativeConnection, nativeCost } from './native-schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const named = z.object({ id: z.string().min(1), name: z.string().min(1) });
const field = z.object({ __typename: z.string(), id: z.string().optional(), name: z.string().optional(), options: z.array(named).optional() });
const issueType = named.extend({ isEnabled: z.boolean() });
const organizationCatalog = z.object({ issueFields: nativeConnection(field), issueTypes: nativeConnection(issueType) });
const schema = z.object({ organization: organizationCatalog, rateLimit: nativeCost });
const catalogPage = schema.extend({ organization: z.object({}).catchall(z.unknown()) });

export const nativeCatalogSelection = 'organization(login:$owner){issueFields(first:10){nodes{__typename ... on IssueFieldSingleSelect{id name options{id name}}} pageInfo{hasNextPage endCursor}} issueTypes(first:10){nodes{id name isEnabled} pageInfo{hasNextPage endCursor}}}';

/** Resolve organization-owned definitions. Never create or repair definitions as a side effect. */
export function nativeCatalog(repository: string, observed?: unknown) {
  const query = `query($owner:String!){${nativeCatalogSelection} rateLimit{cost remaining resetAt}}`;
  const result = schema.safeParse(observed ?? githubGraphqlRequest(query, { owner: repository.split('/')[0] }));
  if (!result.success) throw new VerbRefusal('Native issue fields/types unavailable; ask the organization admin');
  const { issueFields, issueTypes } = result.data.organization;
  const allFields = catalogPages(repository, 'issueFields', '__typename ... on IssueFieldSingleSelect{id name options{id name}}', organizationCatalog.shape.issueFields, issueFields);
  const allTypes = catalogPages(repository, 'issueTypes', 'id name isEnabled', organizationCatalog.shape.issueTypes, issueTypes);
  const fields = allFields.filter(item => item.name === 'Priority');
  if (fields.length !== 1 || fields[0].__typename !== 'IssueFieldSingleSelect' || !fields[0].id || !fields[0].options) throw new VerbRefusal('Native single-select Priority field missing or ambiguous; ask the organization admin');
  return { field: { id: fields[0].id, options: fields[0].options }, types: allTypes.filter(type => type.isEnabled) };
}

export function nativeOption(catalog: ReturnType<typeof nativeCatalog>, name: string) {
  return uniqueNative(catalog.field.options, name, 'Priority option');
}

export function nativeType(catalog: ReturnType<typeof nativeCatalog>, name: string) {
  return uniqueNative(catalog.types, name, 'issue type');
}

function uniqueNative(items: z.infer<typeof named>[], name: string, kind: string) {
  const matches = items.filter(item => item.name === name);
  if (matches.length !== 1) throw new VerbRefusal(`Native ${kind} ${name} missing or ambiguous; ask the organization admin`);
  return matches[0].id;
}

function catalogPages<T>(repository: string, key: string, selection: string,
  connection: z.ZodType<{ nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }>,
  initial: z.infer<typeof connection>) {
  return githubGraphqlPages(cursor => {
    if (cursor === null) return initial;
    const query = `query($owner:String!,$cursor:String!){organization(login:$owner){${key}(first:10,after:$cursor){nodes{${selection}} pageInfo{hasNextPage endCursor}}} rateLimit{cost remaining resetAt}}`;
    const response = catalogPage.safeParse(githubGraphqlRequest(query, { owner: repository.split('/')[0], cursor }));
    if (!response.success) throw new VerbRefusal('Native issue fields/types unavailable; ask the organization admin');
    const result = connection.safeParse(response.data.organization[key]);
    if (!result.success) throw new VerbRefusal('Native issue fields/types unavailable; ask the organization admin');
    return result.data;
  });
}
