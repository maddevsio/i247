import { z } from 'zod';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';

export const deliveryHeadResponse = z.object({
  head: z.object({ sha: commitShaSchema, ref: z.string(), repo: z.object({ full_name: z.string() }) }),
});

export const deliveryPullResponse = deliveryHeadResponse.extend({
  merge_commit_sha: commitShaSchema.nullable().optional(),
  number: githubNumberSchema,
  base: z.object({ ref: z.string() }),
  merged: z.boolean(),
  draft: z.boolean(),
  state: z.string(),
});
