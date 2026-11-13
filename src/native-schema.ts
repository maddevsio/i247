import { z } from 'zod';

export const nativePage = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
export const nativeReference = z.object({ id: z.string().min(1), number: z.number().int().positive(), url: z.url(), state: z.enum(['OPEN', 'CLOSED']) });
export const nativeConnection = <T extends z.ZodType>(node: T) => z.object({ nodes: z.array(node), pageInfo: nativePage });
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
