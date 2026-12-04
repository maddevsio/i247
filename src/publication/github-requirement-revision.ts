import { z } from 'zod';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { GithubRateLimit } from '../github/github-process.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import { issueRecordGeneration } from './github-issue-records.js';
import type { BodyState } from './github-body.js';

const query = (issue: number) => `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issue(number:${issue}){number body lastEditedAt userContentEdits(first:100){nodes{id editedAt deletedAt}}}} rateLimit{cost remaining resetAt}}`;
const edit = z.object({ id: z.string().min(1), editedAt: z.string(), deletedAt: z.string().nullable() });
const response = z.object({ repository: z.object({ issue: z.object({
  number: z.number(), body: z.string(), lastEditedAt: z.string().nullable(), userContentEdits: z.object({ nodes: z.array(edit) }),
}) }) });

/** Match an edit only when GitHub gives its ID, live body and matching last-edited timestamp together. */
export function recordRequirementRevision(settings: ReadinessConfig, body: string, state: BodyState) {
  if (!issueRecordGeneration(body)) return;
  const [owner, name] = settings.repository.split('/');
  let result: unknown;
  try { result = githubGraphqlRequest(query(settings.issue), { owner, name }); }
  catch (error) {
    if (error instanceof GithubRateLimit) throw error;
    return;
  }
  const parsed = response.safeParse(result);
  if (!parsed.success) return;
  const current = parsed.data.repository.issue;
  const matching = current.userContentEdits.nodes.filter(revision => revision.editedAt === current.lastEditedAt);
  if (current.number === settings.issue && current.body === body && matching.length === 1 && matching[0].deletedAt === null) {
    state.requirements.editId = matching[0].id;
  }
}
