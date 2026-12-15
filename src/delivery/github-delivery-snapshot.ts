import { appLogin } from '../github/accounting.js';
import { z } from 'zod';
import { deliveryTargetGraphql } from '../github/delivery-target.js';
import { ciSnapshot } from '../ci/ci.js';
import { deliveryMergeCi, mergeCiFields } from './github-delivery-merge-ci.js';
import { deliveryCi, incompleteDeliverySnapshot, legacyDeliverySnapshot } from './github-delivery-fallback.js';
import type { PublicationObservations } from '../pr/publication-types.js';
import * as fields from '../board/query.js';
import * as graphql from '../github/graphql.js';
import { decodeDeliverySnapshot } from './github-delivery-schema.js';
import type { ReadinessConfig } from '../pr/observation.js';

const changedFilesSchema = z.object({ repository: z.object({ pullRequest: z.object({ files: z.object({ pageInfo: z.object({ hasNextPage: z.boolean() }), nodes: z.array(z.object({ path: z.string(), changeType: z.string() })) }) }) }) });

const suiteFields = fields.boardSuiteFields.replace('workflowRun{', 'workflowRun{displayTitle ');

/** One owned candidate query; large collections use the legacy complete readers. */
export function deliverySnapshotQuery(pr: number, number: number, mergeResult = false, targetBranch?: string) {
  const evidence = mergeResult ? mergeCiFields : suiteFields;
  return `query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){
    issue(number:${number}){number body url}
    ${deliveryTargetGraphql(targetBranch)}{name target{... on Commit{${evidence.replace("first:5", "first:100")}}} compare(headRef:"refs/pull/${pr}/head"){behindBy headTarget{oid}}}
    pullRequest(number:${pr}){${fields.boardPullFields} files(first:100){pageInfo{hasNextPage} nodes{path changeType}} headRepository{nameWithOwner}
      reviews(first:100){pageInfo{hasNextPage} nodes{url state author{login} commit{oid}}}
      commits(last:1){pageInfo{hasNextPage} nodes{commit{${evidence}}}}
    }
  } rateLimit{cost remaining resetAt}}`;
}

export function githubDeliverySnapshot(settings: ReadinessConfig, pr: number, knownCi?: PublicationObservations['ci']) {
  if (appLogin()) return { ...legacyDeliverySnapshot(settings, pr, knownCi), workflowChanged: undefined, workflowScopes: undefined };
  const [owner, name] = settings.repository.split('/');
  let workflowScopes: string | undefined;
  const payload: unknown = graphql.githubGraphqlRequest(deliverySnapshotQuery(pr, settings.issue, settings.delivery.freshness === 'merge-result', settings.delivery.targetBranch), { owner, name }, headers => { workflowScopes = /^x-oauth-scopes:[ \t]*(.*)\r?$/im.exec(headers)?.[1]; });
  try { return { ...decodeSnapshot(settings, pr, payload, knownCi), workflowScopes }; }
  catch (error) {
    if (!incompleteDeliverySnapshot(error)) throw error;
    return { ...legacyDeliverySnapshot(settings, pr, knownCi), workflowChanged: undefined, workflowScopes: undefined };
  }
}

function decodeSnapshot(settings: ReadinessConfig, pr: number, payload: unknown, knownCi?: PublicationObservations['ci']) {
  const snapshot = decodeDeliverySnapshot(settings, pr, payload);
  const ci = settings.outcomes.some(row => row.source === 'ci') && !(snapshot.facts.pull.merged && settings.delivery.freshness === 'merge-result') ? knownCi?.get(snapshot.facts.pull.head.sha) ?? (settings.delivery.freshness === 'head-contains-base' ? deliveryCi(settings, snapshot.facts.pull.head.sha, snapshot.commit) : deliveryMergeCi(settings, pr, payload) ?? ciSnapshot(settings, { sha: snapshot.facts.pull.head.sha, pr: String(pr) })) : null;
  const files = changedFilesSchema.parse(payload).repository.pullRequest.files;
  const complete = !files.pageInfo.hasNextPage && files.nodes.every(file => ['ADDED', 'MODIFIED', 'DELETED'].includes(file.changeType));
  const workflowChanged = complete ? files.nodes.some(file => file.path.startsWith('.github/workflows/')) : undefined;
  return { ...snapshot, ci, workflowSafe: workflowChanged === false, workflowChanged };
}
