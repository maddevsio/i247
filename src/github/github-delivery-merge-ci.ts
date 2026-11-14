import { z } from 'zod';
import { boardCi, BoardCiObservationError } from '../board/board-ci.js';
import { mergeResultRef } from '../delivery/merge-result.js';
import { githubCompleteConnection as connection } from './github-graphql-pagination.js';
import { CiApiError } from '../ci/ci-api.js';
import { incompleteDeliverySnapshot } from './github-delivery-fallback.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const commit = z.object({ oid: sha, parents: connection(z.object({ oid: sha })) });
export const deliveryMergeFields = 'potentialMergeCommit{oid parents(first:3){pageInfo{hasNextPage} nodes{oid}}}';
export const deliveryMergeRefs = `refs(refPrefix:"refs/i247/merge-result/",first:20){pageInfo{hasNextPage} nodes{prefix name target{... on Commit{oid parents(first:3){pageInfo{hasNextPage} nodes{oid}}}}}}`;

/** Only complete, successful tuple-bound evidence replaces the existing CI reader. */
export function deliveryMergeCi(settings: ReadinessConfig, pr: number, payload: unknown) {
  const repository = z.object({ repository: z.object({ defaultBranchRef: z.object({ name: z.string(), target: z.object({ oid: sha }).passthrough() }),
    refs: connection(z.object({ prefix: z.string(), name: z.string(), target: commit })),
    pullRequest: z.object({ state: z.string(), mergeable: z.string(), headRefOid: sha, baseRefName: z.string(), potentialMergeCommit: commit.nullable(),
      commits: connection(z.object({ commit: z.object({ oid: sha }).passthrough() })) }),
  }) }).parse(payload).repository;
  const pull = repository.pullRequest;
  if (pull.baseRefName !== repository.defaultBranchRef.name || pull.state !== 'OPEN' || pull.mergeable !== 'MERGEABLE' || !pull.potentialMergeCommit) return null;
  const head = pull.headRefOid, base = repository.defaultBranchRef.target.oid;
  const matches = (value: z.infer<typeof commit>) => value.parents.nodes.length === 2 && value.parents.nodes[0].oid === base && value.parents.nodes[1].oid === head;
  const generated = pull.potentialMergeCommit;
  if (generated.parents.nodes.length !== 2 || generated.parents.nodes[1].oid !== head) return null;
  const retained = repository.refs.nodes.find(ref => ref.prefix + ref.name === mergeResultRef({ pr, head, base }));
  const tested = retained?.target ?? generated;
  if (!matches(tested)) return null;
  const commits = [repository.defaultBranchRef.target, pull.commits.nodes.at(-1)!.commit];
  try {
    const ci = boardCi(settings, head, { oid: head, checkSuites: { pageInfo: { hasNextPage: false }, nodes: commits.flatMap(value => z.object({ checkSuites: connection(z.unknown()) }).parse(value).checkSuites.nodes.map(row => ({ ...z.record(z.string(), z.unknown()).parse(row), head: value.oid }))) } }, { pr, base, merge: tested.oid, ref: pull.baseRefName });
    return ci.status === 'success' ? ci : null;
  } catch (error) {
    if (!fallbackError(error)) throw error;
    return null;
  }
}

function fallbackError(error: unknown) {
  return incompleteDeliverySnapshot(error) || error instanceof BoardCiObservationError || error instanceof CiApiError || error instanceof SyntaxError;
}
