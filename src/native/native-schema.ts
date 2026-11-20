import { githubNumberSchema } from '../model/github-number.js';
import { z } from 'zod';
import { githubConnection } from '../github/github-graphql-pagination.js';

export const nativeReference = z.object({ id: z.string().min(1), number: githubNumberSchema, url: z.url(), state: z.enum(['OPEN', 'CLOSED']) });
export const nativeConnection = githubConnection;
const named = z.object({ id: z.string().min(1), name: z.string().min(1) });
export const nativeFieldValue = z.object({ __typename: z.string(), field: named.optional(), optionId: z.string().nullable().optional(), value: z.string().optional() }).refine(value => value.__typename !== 'IssueFieldSingleSelectValue' || value.field !== undefined, 'Native single-select field identity unavailable');
export const nativeIssueSchema = nativeReference.extend({
  parent: nativeReference.nullable(), issueType: named.nullable(),
  blockedBy: nativeConnection(nativeReference), blocking: nativeConnection(nativeReference),
  subIssues: nativeConnection(nativeReference), issueFieldValues: nativeConnection(nativeFieldValue),
});
export type NativeIssue = z.infer<typeof nativeIssueSchema>;
export type NativeReference = z.infer<typeof nativeReference>;
export const nativeCost = z.object({ cost: z.number().int().nonnegative(), remaining: z.number().int().nonnegative(), resetAt: z.iso.datetime() });

export const nativeValueSelection = '__typename ... on IssueFieldSingleSelectValue { optionId value field { ... on IssueFieldSingleSelect { id name } } }';
