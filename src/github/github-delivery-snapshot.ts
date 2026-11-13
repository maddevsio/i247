import { ciSnapshot } from '../ci/ci.js';
import { deliveryCi, incompleteDeliverySnapshot, legacyDeliverySnapshot } from './github-delivery-fallback.js';
import type { PublicationObservations } from '../pr/pr-publication-types.js';
import * as fields from '../board/board-query.js';
import * as graphql from './github-graphql.js';
import { decodeDeliverySnapshot } from './github-delivery-schema.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';

/** One owned candidate query; large collections use the legacy complete readers. */
export function deliverySnapshotQuery(pr: number, number: number) {
  return `query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){
    issue(number:${number}){number body url}
    defaultBranchRef{compare(headRef:"refs/pull/${pr}/head"){behindBy headTarget{oid}}}
    pullRequest(number:${pr}){${fields.boardPullFields} headRepository{nameWithOwner}
      reviews(first:100){pageInfo{hasNextPage} nodes{url state author{login} commit{oid}}}
      commits(last:1){pageInfo{hasNextPage} nodes{commit{${fields.boardSuiteFields}}}}
    }
  } rateLimit{cost remaining resetAt}}`;
}

export function githubDeliverySnapshot(settings: ReadinessConfig, pr: number, knownCi?: PublicationObservations['ci']) {
  const [owner, name] = settings.repository.split('/');
  const payload = graphql.githubGraphqlRequest(deliverySnapshotQuery(pr, settings.issue), { owner, name });
  try { return decodeSnapshot(settings, pr, payload, knownCi); }
  catch (error) {
    if (!incompleteDeliverySnapshot(error)) throw error;
    return legacyDeliverySnapshot(settings, pr, knownCi);
  }
}

function decodeSnapshot(settings: ReadinessConfig, pr: number, payload: unknown, knownCi?: PublicationObservations['ci']) {
  const snapshot = decodeDeliverySnapshot(settings, pr, payload);
  const ci = settings.outcomes.some(row => row.source === 'ci') && !(snapshot.facts.pull.merged && settings.delivery.freshness === 'merge-result') ? knownCi?.get(snapshot.facts.pull.head.sha) ?? (settings.delivery.freshness === 'head-contains-base' ? deliveryCi(settings, snapshot.facts.pull.head.sha, snapshot.commit) : ciSnapshot(settings, { sha: snapshot.facts.pull.head.sha, pr: String(pr) })) : null;
  return { facts: snapshot.facts, head: snapshot.head, ci };
}
