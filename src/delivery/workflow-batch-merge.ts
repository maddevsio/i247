import type { ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubExec } from '../github/github-process.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { mergeParentCount } from '../model/git-identity.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { github } from '../pr/pr-observation.js';
import type { WorkflowCandidate } from '../runtime/management-state.js';
import { fastForwardPrimary } from '../task/writer-release.js';
import type { WorkflowDeliveryIntent } from './workflow-delivery-state.js';

const branch = z.object({ protected: z.boolean(), commit: z.object({ sha: commitShaSchema }) });
const commit = z.object({ sha: commitShaSchema, parents: z.array(z.object({ sha: commitShaSchema })) });

export class BatchPushUncertain extends VerbRefusal {}

/** Publish the exact tested prefix, with an atomic expected-base lease on the receiving ref. */
export function pushTestedBatchPrefix(config: FactoryConfig, candidate: WorkflowCandidate, intent: WorkflowDeliveryIntent, guard: () => void) {
  const { repository, head } = candidate;
  const root = `repos/${repository}`;
  const observed = commit.parse(github(`${root}/commits/${intent.tested}`));
  if (observed.sha !== intent.tested || observed.parents.length !== mergeParentCount
    || observed.parents[0].sha !== intent.base || observed.parents[1].sha !== head) {
    throw new VerbRefusal('Tested batch prefix does not have the expected base and head parents.');
  }
  const base = branch.parse(github(`${root}/branches/${encodeURIComponent(intent.base_ref)}`));
  if (base.protected || base.commit.sha !== intent.base) throw new VerbRefusal('Batch delivery requires the unchanged, unprotected base.');
  const remote = `https://github.com/${repository}.git`;
  const options: ExecFileSyncOptionsWithStringEncoding = { cwd: config.root, encoding: 'utf8', timeout: config.delivery.queue.gitTimeoutMs, stdio: ['ignore', 'pipe', 'pipe'] };
  githubExec('git', ['fetch', '--no-tags', '--no-write-fetch-head', remote, intent.tested], options);
  guard();
  const ref = `refs/heads/${intent.base_ref}`;
  try {
    githubExec('git', ['push', '--porcelain', `--force-with-lease=${ref}:${intent.base}`, remote, `${intent.tested}:${ref}`], { ...options, env: { ...process.env, LC_ALL: 'C' } });
  } catch (error) {
    if (pushRejected(error, ref)) throw new VerbRefusal('Git rejected the tested batch prefix.', { cause: error });
    throw new BatchPushUncertain('Batch prefix push refused or uncertain; inspect the base and PR before retrying.', { cause: error });
  }
  fastForwardPrimary(config.githubReadiness!.testFixture);
}

/** Use Git's per-ref status; a remote failure can still have updated the ref. */
function pushRejected(error: unknown, ref: string) {
  const stdout = String((error as { stdout?: unknown } | null)?.stdout ?? '');
  return stdout.split(/\r?\n/).some(line => {
    const [flag, update, summary] = line.split('\t');
    return flag === '!' && update?.endsWith(`:${ref}`) && /^\[(?:remote )?rejected\](?: |$)/.test(summary);
  });
}
