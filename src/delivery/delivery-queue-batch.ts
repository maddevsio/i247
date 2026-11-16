import { batchMemberActive, verifyBatchFreshness } from './delivery-batch-freshness.js';
import { withDeliveryMarkers } from './delivery-marker.js';
import { resolve } from 'node:path';
import { queueBatchCi } from '../ci/queue-batch-ci.js';
import { failedCiStep } from '../ci/ci-step-failure.js';
import { githubExec, GithubRateLimit } from '../github/github-process.js';
import { github, liveBaseComparison, readinessForIssue } from '../pr/pr-observation.js';
import * as taskVerbs from '../task/task-verbs.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { composeBatch } from './delivery-batch-candidate.js';
import { deliverBatch, type BatchCandidate, type BatchMember } from './delivery-batch.js';
import type { QueueContext } from './delivery-queue-context.js';
import type { QueueCandidate } from './delivery-queue-selection.js';
import { prepareQueueCandidate } from './delivery-queue-candidate.js';
import { z } from 'zod';

type Entry = { issue: number; pr: number | null; status: 'delivered' | 'skipped'; next: string };

/** The queue retains admission and publication ownership around the batch algorithm. */
export async function deliverQueueBatch(context: QueueContext, selected: QueueCandidate[], entries: Entry[]) {
  const members: BatchMember[] = [];
  const owners = new Map<number, string>();
  const reject = (member: Pick<BatchMember, 'issue' | 'pr'>, reason: string) => entries.push({ issue: member.issue, pr: member.pr, status: 'skipped', next: `${owners.get(member.pr) ?? 'Implementer'}: ${reason}; i247 task-status --project ${context.projectId} --issue ${member.issue}` });
  for (const item of selected) {
    try {
      const { facts, status } = prepareQueueCandidate(context, item, readinessForIssue(context.settings, item.issue));
      owners.set(item.pr, status.owner);
      if (facts.pull.merged) {
        taskVerbs.runTaskVerb(context.config, context.actor, { command: 'deliver', projectId: context.projectId, issue: item.issue, pr: item.pr });
        entries.push({ issue: item.issue, pr: item.pr, status: 'delivered', next: `Recovered verified merge and issue closure at ${facts.pull.head.sha}` });
        continue;
      }
      members.push({ issue: item.issue, pr: item.pr, head: facts.pull.head.sha });
    } catch (error) { queueError(error); reject(item, message(error)); }
  }
  const maximum = context.project.delivery?.batch?.max ?? 3;
  for (let offset = 0; offset < members.length; offset += maximum) {
    const group = members.slice(offset, offset + maximum);
    try { await runQueueBatch(context, group, entries, reject); }
    catch (error) { queueError(error); for (const member of members.slice(offset)) if (!entries.some(entry => entry.pr === member.pr)) reject(member, message(error)); return; }
  }
}

async function runQueueBatch(context: QueueContext, group: BatchMember[], entries: Entry[], reject: (member: BatchMember, reason: string) => void) {
  const { config, projectId, project, settings, actor } = context;
  const remote = `https://github.com/${settings.repository}.git`;
  const options = { root: project.root, remote, directory: resolve(project.root, project.deliveryQueue.stateDirectory), timeout: project.deliveryQueue.gitTimeoutMs };
  const refs = new Map<string, string>(), checks = new Map<string, Awaited<ReturnType<typeof queueBatchCi>>>();
  let expectedBase = '';
  await withDeliveryMarkers(project, group, () => deliverBatch(group, {
    compose: members => {
      const base = liveBaseComparison(settings, members[0].head);
      expectedBase = base.sha;
      return composeBatch(expectedBase, refreshMembers(context, members, reject, base.ref), options, reject, (ref, candidate) => {
        publishBatch(context, ref, candidate);
        refs.set(candidate.merge, ref.slice('refs/heads/'.length));
      });
    },
    check: async candidate => {
      const ci = await queueBatchCi(config, projectId, candidate, refs.get(candidate.merge)!);
      checks.set(candidate.merge, ci);
      return ci.status === 'success' ? { status: 'success', run: ci.run!.html_url } : { status: 'failure', step: `${failedCiStep(ci)?.step.name ?? ci.reason}; ${ci.run!.html_url}` };
    },
    deliver: (candidate, position) => {
      const member = candidate.members[position], ci = checks.get(candidate.merge)!;
      const batch = { projectId, candidate, position, ci, expectedBase };
      // Reject drift before publication; delivery checks again immediately before its merge effect.
      verifyBatchFreshness(readinessForIssue(settings, member.issue), member.pr, member.head, batch);
      const observations = { ci: new Map([[member.head, { ...ci, batch: { candidate: candidate.merge, head: member.head, pr: member.pr, position: position + 1 } }]]), briefs: new Map(), batch };
      const result = taskVerbs.runTaskVerb(config, actor, { command: 'deliver', projectId, issue: member.issue, pr: member.pr }, undefined, observations);
      const verified = result.verification!.status === 'matched';
      entries.push({ issue: member.issue, pr: member.pr, status: 'delivered', next: `${verified ? 'Verified' : 'Unverified'} batch ${candidate.merge}, position ${position + 1}, CI ${ci.run!.html_url}` });
      if (!result.verification!.mergeCommit || !verified) throw new VerbRefusal('Batch post-merge verification unavailable or mismatched; stop delivery');
      expectedBase = result.verification!.mergeCommit!;
    },
    reject,
  }));
}

function publishBatch(context: QueueContext, ref: string, candidate: BatchCandidate) {
  const repository = context.settings.repository;
  const endpoint = `repos/${repository}/git/matching-refs/heads/${ref.slice('refs/heads/'.length)}`;
  const observe = () => z.array(z.object({ ref: z.string(), object: z.object({ sha: z.string() }) })).parse(github(endpoint)).find(value => value.ref === ref);
  const before = observe();
  if (before && before.object.sha !== candidate.merge) throw new VerbRefusal('Batch ref collision');
  if (!before) githubExec('git', ['push', `--force-with-lease=${ref}:`, `https://github.com/${repository}.git`, `${candidate.merge}:${ref}`], { cwd: context.project.root, encoding: 'utf8', timeout: context.project.deliveryQueue.gitTimeoutMs });
  if (observe()?.object.sha !== candidate.merge) throw new VerbRefusal('Batch push readback uncertain; inspect retained manifest before retrying');
}
function queueError(error: unknown) { if (error instanceof GithubRateLimit) throw error; }
function message(error: unknown) { return error instanceof VerbRefusal ? error.message : 'Batch observation or effect uncertain; inspect retained evidence before explicitly retrying'; }

function refreshMembers(context: QueueContext, members: BatchMember[], reject: (member: BatchMember, reason: string) => void, target: string) {
  return members.flatMap(member => {
    try {
      const { facts } = prepareQueueCandidate(context, member, readinessForIssue(context.settings, member.issue));
      if (!batchMemberActive(facts, target)) throw new VerbRefusal('Batch member no longer active on the target base; recover delivery before recomposing');
      return [{ ...member, head: facts.pull.head.sha }];
    } catch (error) { queueError(error); reject(member, message(error)); return []; }
  });
}
