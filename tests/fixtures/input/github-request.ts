import { z } from 'zod';

const stdinSchema = z.object({ input: z.string() });
const labelNames = z.array(z.string());

export const githubBodyInputSchema = z.object({ body: z.string() });
export const githubLabelsInputSchema = z.object({ labels: labelNames });
export const githubIssueWriteSchema = githubBodyInputSchema.extend(githubLabelsInputSchema.shape);
export const githubIssuePatchSchema = githubIssueWriteSchema.partial({ labels: true });
export const githubGraphqlInputSchema = z.object({
  query: z.string(),
  variables: z.record(z.string(), z.string()).default({}),
});

export function readGithubInput<T extends z.ZodType>(options: unknown, schema: T): z.output<T> {
  const { input } = stdinSchema.parse(options);
  return schema.parse(JSON.parse(input));
}
