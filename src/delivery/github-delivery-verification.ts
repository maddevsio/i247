import { issueProtocolState } from '../publication/github-issue-records.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { z } from 'zod';
import { type BodyState } from '../publication/github-body.js';
import { github, type ReadinessConfig } from '../pr/observation.js';
import { writeDeliveryState } from './github-delivery-record.js';
import { verifyDeliveryFreshness } from './freshness.js';
import type { DeliveryPull, DeliveryVerification } from './forge.js';

const issueBodySchema = z.object({ body: z.string() });

const sha = commitShaSchema;
const issueBody = (settings: ReadinessConfig) => issueBodySchema.parse(github(`repos/${settings.repository}/issues/${settings.issue}`)).body;

/** The saved observed base survives uncertain merge execution and later base movement. */
export function prepareDeliveryMerge(settings: ReadinessConfig, pr: number, head: string, batchFreshness?: (head: string) => { base: string; merge: string; batch?: { candidate: string; run: string; position: number } }) {
  const observed = batchFreshness ? { ...batchFreshness(head), ci: null } : { ...verifyDeliveryFreshness(settings, pr, head), batch: undefined };
  const candidate = { ...observed, observedAt: new Date().toISOString() };
  if (!candidate.merge) return candidate;
  const run = candidate.ci?.run;
  writeDeliveryState(settings, issueBody(settings), (state, at) => {
    const saved = state.deliveryVerification;
    if (saved?.pr === pr && saved.head === head && saved.expectedBase === candidate.base && saved.testedMerge === candidate.merge && saved.status === 'pending') return false;
    state.deliveryVerification = { ...saved, pr, head, expectedBase: candidate.base, testedMerge: candidate.merge,
      batch: candidate.batch, ci: run ? { run: run.id, attempt: run.run_attempt } : undefined, mergeCommit: null, actualParent: null, status: 'pending', warning: null, at };
    return true;
  });
  return candidate;
}

/** Detection after the irreversible merge is not a base-SHA compare-and-swap guard. */
export function verifyDeliveryMerge(settings: ReadinessConfig, pr: number, pull: DeliveryPull): DeliveryVerification {
  const body = issueBody(settings);
  const saved = issueProtocolState(settings, { body, html_url: `https://github.com/${settings.repository}/issues/${settings.issue}` })?.deliveryVerification;
  const current = saved?.pr === pr && saved.head === pull.head.sha ? saved : null;
  const commit = pull.mergeCommit ?? null;
  const cached = cachedEvidence(current, commit);
  const evidence = cached ?? observeVerification(settings, pr, pull, current);
  if (evidence.warning) process.stderr.write(evidence.warning + '\n');
  writeDeliveryState(settings, body, (state, at) => {
    if (cached) return false;
    state.deliveryVerification = { ...state.deliveryVerification, ...evidence, ci: current?.ci, at };
    return true;
  });
  return evidence;
}

function cachedEvidence(saved: BodyState['deliveryVerification'] | null, commit: string | null): DeliveryVerification | null {
  if (!saved || saved.mergeCommit !== commit || saved.status === 'pending' || saved.actualTree === undefined || saved.status === 'unknown' && saved.expectedBase !== null) return null;
  const { pr, head, expectedBase, testedMerge, mergeCommit, actualParent, status, warning, actualTree, testedTree } = saved;
  return { pr, head, expectedBase, testedMerge, mergeCommit, actualParent, status, warning, actualTree, testedTree };
}

function observeVerification(settings: ReadinessConfig, pr: number, pull: DeliveryPull, saved: BodyState['deliveryVerification'] | null): DeliveryVerification {
  const mergeCommit = pull.mergeCommit ?? null;
  const actual = observeCommit(settings, mergeCommit);
  const actualParent = actual?.parents[0].sha ?? null;
  const tested = observeCommit(settings, saved?.testedMerge ?? null);
  const expectedBase = saved?.expectedBase ?? null;
  const actualTree = commitTree(actual), testedTree = commitTree(tested);
  const status = verificationStatus(expectedBase, actualParent, actualTree, testedTree);
  const evidence: DeliveryVerification = { pr, head: pull.head.sha, expectedBase, testedMerge: saved?.testedMerge ?? null, mergeCommit, actualParent, testedTree, actualTree, status, warning: null };
  evidence.warning = status === 'matched' ? null : verificationWarning(evidence, settings.repository);
  return evidence;
}

/** The selected project's finding inventory is the incident destination, never this installation's issue number. */
function verificationWarning(evidence: DeliveryVerification, repository: string) {
  return `WARNING: merged PR #${evidence.pr}: merge-parent verification ${evidence.status}; expected base ${evidence.expectedBase ?? 'unknown'}, actual parent ${evidence.actualParent ?? 'unknown'}, commit ${evidence.mergeCommit ?? 'unknown'}. Report safety occurrence as a finding in ${repository} (label finding: https://github.com/${repository}/issues?q=label%3Afinding), delivered tree ${evidence.actualTree ?? 'unknown'}, tested tree ${evidence.testedTree ?? 'unknown'}; no auto-revert. Inspect push CI for the delivery branch before further delivery.`;
}

const observedCommitSchema = z.object({ sha: z.string(), commit: z.object({ tree: z.object({ sha }) }), parents: z.array(z.object({ sha })).min(1) });

function observeCommit(settings: ReadinessConfig, commit: string | null) {
  if (!commit) return null;
  try {
    const observed = observedCommitSchema
      .parse(github(`repos/${settings.repository}/commits/${commit}`));
    return observed.sha === commit ? observed : null;
  } catch { return null; }
}

function verificationStatus(base: string | null, parent: string | null, actual: string | null, tested: string | null) {
  if (!base || !parent || !tested) return 'unknown' as const;
  return base === parent && actual === tested ? 'matched' as const : 'mismatch' as const;
}

function commitTree(commit: ReturnType<typeof observeCommit>) {
  return commit?.commit.tree.sha ?? null;
}
