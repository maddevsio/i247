import type { PublicationObservations } from './pr-publication-types.js';
import * as fields from './board-query.js';
import { boardCi } from './board-ci.js';
import * as graphql from './github-graphql.js';
import { decodeDeliverySnapshot } from './github-delivery-schema.js';
import type { ReadinessConfig } from './pr-observation.js';

/** One owned query for candidate facts; incomplete collections always refuse. */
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
  const snapshot = decodeDeliverySnapshot(settings, pr, payload);
  const ci = settings.outcomes.some(row => row.source === 'ci') ? knownCi?.get(snapshot.facts.pull.head.sha) ?? boardCi(settings, snapshot.facts.pull.head.sha, snapshot.commit) : null;
  return { ...snapshot, ci };
}
