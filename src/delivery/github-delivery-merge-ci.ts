import { namedDeliveryTarget, requireDeliveryTarget } from '../github/delivery-target.js';
import { mergeParentCount } from '../model/git-identity.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { ciIdentityTitle } from '../ci/ci-identity.js';
import { z } from 'zod';
import { boardSuiteFields } from '../board/query.js';
import { boardCi } from '../board/ci.js';
import { mergeResultRef } from './merge-result.js';
import { mergeResultTitle } from '../ci/merge-result.js';
import { githubCompleteConnection as connection, githubConnection } from '../github/graphql-pagination.js';
import { parallelGithubReads } from '../github/parallel-read.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { ReadinessConfig } from '../pr/observation.js';

export const mergeCiFields = boardSuiteFields.replace('workflowRun{', 'workflowRun{displayTitle ')
  .replace('nodes{name status', 'nodes{steps(first:10){pageInfo{hasNextPage} nodes{name}} name status');

const sha = commitShaSchema;
const retainedRefsSchema = z.array(z.object({ ref: z.string(), object: z.object({ sha }) }));
const mergeParentsSchema = z.object({ sha, parents: z.array(z.object({ sha })) });

// This page supplies lookup addresses only; boardCi rechecks the full job attempt.
const identityStep = z.object({ name: z.string(), steps: githubConnection(z.object({ name: z.string() })).optional() }).passthrough();
const suite = z.object({ checkRuns: connection(identityStep), app: z.object({ slug: z.string() }).nullable(), workflowRun: z.object({ displayTitle: z.string().transform(ciIdentityTitle), event: z.string(), runAttempt: z.int().positive(), url: z.string(), file: z.object({ path: z.string() }) }).passthrough().nullable() }).passthrough();
const commit = z.object({ oid: sha, checkSuites: connection(suite) });
const repository = z.object({ repository: z.object({ defaultBranchRef: z.object({ name: z.string(), target: commit }),
  pullRequest: z.object({ state: z.string(), mergeable: z.string(), headRefOid: sha, baseRefName: z.string(), commits: connection(z.object({ commit })) }),
}) });

/** Input-derived step names (or legacy full titles) supply speculative read addresses. */
export function deliveryMergeCi(settings: ReadinessConfig, pr: number, payload: unknown) {
  if (namedDeliveryTarget(settings.delivery.targetBranch)) return null;
  try { return observeMergeCi(settings, pr, payload); }
  catch (error) {
    if (error instanceof VerbRefusal) throw error;
    return null;
  }
}

function observeMergeCi(settings: ReadinessConfig, pr: number, payload: unknown) {
  const data = repository.parse(payload).repository;
  const pull = data.pullRequest;
  requireDeliveryTarget(data.defaultBranchRef.name, pull.baseRefName);
  if (pull.state !== 'OPEN' || pull.mergeable !== 'MERGEABLE') return null;
  const head = pull.headRefOid, base = data.defaultBranchRef.target.oid;
  const commits = [data.defaultBranchRef.target, pull.commits.nodes.at(-1)!.commit];
  const claims = commits.flatMap(value => value.checkSuites.nodes.map(row => ({ row, head: value.oid })))
    .flatMap(value => mergeClaim(settings, pr, head, base, value));
  if (claims.length !== 1) return null;
  const claim = claims[0], root = `repos/${settings.repository}`;
  const [refs, tested, jobs] = parallelGithubReads([`${root}/git/matching-refs/i247/merge-result/`, `${root}/commits/${claim.merge}`,
    `${root}/actions/runs/${claim.run}/attempts/${claim.row.workflowRun!.runAttempt}/jobs?per_page=100`]);
  if (!verifiedTuple(refs, tested, { pr, head, base, merge: claim.merge })) return null;
  const ci = boardCi(settings, head, { oid: head, checkSuites: { pageInfo: { hasNextPage: false }, nodes: [{ ...claim.row, head: claim.head }] } },
    { pr, base, merge: claim.merge, ref: pull.baseRefName, jobs });
  return ci.status === 'success' ? ci : null;
}

function mergeClaim(settings: ReadinessConfig, pr: number, head: string, base: string, value: { row: z.infer<typeof suite>; head: string }) {
  const run = value.row.workflowRun;
  if (value.row.app?.slug !== 'github-actions' || !run || run.event !== 'workflow_dispatch' || run.file.path !== `.github/workflows/${settings.ciSource?.workflow}`) return [];
  const titles = value.row.checkRuns.nodes.filter(job => settings.requiredChecks.includes(job.name))
    .flatMap(job => job.steps?.nodes ?? []).map(step => step.name).filter(name => name.startsWith('Verify candidate identity · '));
  if (titles.length > 1) return [];
  const title = titles.length ? titles[0].slice('Verify candidate identity · '.length) : run.displayTitle;
  const merge = / · merge ([a-f0-9]{40}) · /.exec(title)?.[1];
  const id = /\/actions\/runs\/([1-9][0-9]*)$/.exec(run.url)?.[1];
  return merge && id && title === mergeResultTitle(String(pr), merge, head, base, false) && [true, false].some(short => run.displayTitle === mergeResultTitle(String(pr), merge, head, base, short)) ? [{ ...value, merge, run: id }] : [];
}

function verifiedTuple(refs: unknown, tested: unknown, pair: { pr: number; head: string; base: string; merge: string }) {
  const retained = retainedRefsSchema.parse(refs)
    .find(ref => ref.ref === mergeResultRef(pair));
  if (retained?.object.sha !== pair.merge) return false;
  const value = mergeParentsSchema.parse(tested);
  return value.sha === pair.merge && value.parents.length === mergeParentCount && value.parents[0].sha === pair.base && value.parents[1].sha === pair.head;
}
