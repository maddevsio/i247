import { z } from 'zod';
import { ciSnapshot } from '../ci/ci.js';
import { deliveryMergeCi } from './github-delivery-merge-ci.js';
import { deliveryCi, incompleteDeliverySnapshot, legacyDeliverySnapshot } from './github-delivery-fallback.js';
import type { PublicationObservations } from '../pr/pr-publication-types.js';
import * as fields from '../board/board-query.js';
import * as graphql from './github-graphql.js';
import { decodeDeliverySnapshot } from './github-delivery-schema.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';

const suiteFields = fields.boardSuiteFields.replace('workflowRun{', 'workflowRun{displayTitle ');

/** One owned candidate query; large collections use the legacy complete readers. */
export function deliverySnapshotQuery(pr: number, number: number, mergeResult = false) {
  const evidence = mergeResult ? suiteFields.replace('nodes{name status', 'nodes{steps(first:1,number:5){pageInfo{hasNextPage} nodes{name}} name status') : suiteFields;
  return `query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){
    issue(number:${number}){number body url}
    defaultBranchRef{name target{... on Commit{${evidence.replace("first:5", "first:100")}}} compare(headRef:"refs/pull/${pr}/head"){behindBy headTarget{oid}}}
    pullRequest(number:${pr}){${fields.boardPullFields} files(first:100){pageInfo{hasNextPage} nodes{path changeType}} headRepository{nameWithOwner}
      reviews(first:100){pageInfo{hasNextPage} nodes{url state author{login} commit{oid}}}
      commits(last:1){pageInfo{hasNextPage} nodes{commit{${evidence}}}}
    }
  } rateLimit{cost remaining resetAt}}`;
}

export function githubDeliverySnapshot(settings: ReadinessConfig, pr: number, knownCi?: PublicationObservations['ci']) {
  const [owner, name] = settings.repository.split('/');
  const payload = graphql.githubGraphqlRequest(deliverySnapshotQuery(pr, settings.issue, settings.delivery.freshness === 'merge-result'), { owner, name });
  try { return decodeSnapshot(settings, pr, payload, knownCi); }
  catch (error) {
    if (!incompleteDeliverySnapshot(error)) throw error;
    return legacyDeliverySnapshot(settings, pr, knownCi);
  }
}

function decodeSnapshot(settings: ReadinessConfig, pr: number, payload: unknown, knownCi?: PublicationObservations['ci']) {
  const snapshot = decodeDeliverySnapshot(settings, pr, payload);
  const ci = settings.outcomes.some(row => row.source === 'ci') && !(snapshot.facts.pull.merged && settings.delivery.freshness === 'merge-result') ? knownCi?.get(snapshot.facts.pull.head.sha) ?? (settings.delivery.freshness === 'head-contains-base' ? deliveryCi(settings, snapshot.facts.pull.head.sha, snapshot.commit) : deliveryMergeCi(settings, pr, payload) ?? ciSnapshot(settings, { sha: snapshot.facts.pull.head.sha, pr: String(pr) })) : null;
  const files = z.object({ repository: z.object({ pullRequest: z.object({ files: z.object({ pageInfo: z.object({ hasNextPage: z.boolean() }), nodes: z.array(z.object({ path: z.string(), changeType: z.string() })) }) }) }) }).parse(payload).repository.pullRequest.files;
  const workflowSafe = !files.pageInfo.hasNextPage && files.nodes.every(file => ['ADDED', 'MODIFIED', 'DELETED'].includes(file.changeType) && !file.path.startsWith('.github/workflows/'));
  return { ...snapshot, ci, workflowSafe };
}
