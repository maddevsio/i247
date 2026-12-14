import { deliveryTargetGraphql, observedGraphqlTarget, requireDeliveryTarget } from '../github/delivery-target.js';
import { github } from '../pr/observation.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { z } from 'zod';
import { ciSnapshot } from '../ci/ci.js';
import { githubGraphqlRequest } from '../github/graphql.js';
import { deliveryMergeCi, mergeCiFields } from './github-delivery-merge-ci.js';
import type { ReadinessConfig } from '../pr/observation.js';

const freshnessBaseSchema = z.object({ repository: z.object({ defaultBranchRef: z.object({ name: z.string().min(1),
    target: z.object({ oid: commitShaSchema }), compare: z.object({ behindBy: z.int().nonnegative() }) }).nullable() }) });

/** Fresh base and CI observations share the same two-round reader as readiness. */
export function deliveryFreshness(settings: ReadinessConfig, pr: number, head: string) {
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
    ${deliveryTargetGraphql(settings.delivery.targetBranch)}{name target{... on Commit{${mergeCiFields.replace('first:5', 'first:100')}}} compare(headRef:"${head}"){behindBy}}
    pullRequest(number:${pr}){state mergeable headRefOid baseRefName commits(last:1){pageInfo{hasNextPage} nodes{commit{${mergeCiFields}}}}}
  } rateLimit{cost remaining resetAt}}`;
  const [owner, name] = settings.repository.split('/');
  const payload: unknown = githubGraphqlRequest(query, { owner, name });
  const base = observedGraphqlTarget(`repos/${settings.repository}`, github, freshnessBaseSchema.parse(payload).repository.defaultBranchRef, settings.delivery.targetBranch);
  const observed = deliveryMergeCi(settings, pr, payload);
  const ci = observed?.candidate_sha === head ? observed : ciSnapshot(settings, { sha: head, pr: String(pr), mode: 'merge-result' });
  if (ci.status === 'success') requireDeliveryTarget(base.name, ci.base_ref);
  return { base: base.target.oid, ci };
}
