import { activeRoutingLabel, managedRoutingLabel, scopedLabel } from '../config/cooperative-labels.js';
import { targetedLabels } from '../pr/targeted-labels.js';
import { requireCooperativePr } from '../pr/cooperative-pr.js';
import { requireIssueOwnership, syncCooperativeMarkers } from '../task/cooperative-ownership.js';
import { ciSnapshot } from '../ci/ci.js';
import { cleanBaseCi, requireCarriedCi } from '../ci/clean-base-ci.js';
import { deliveryPullResponse } from './pull-schema.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { requireWorkflowScope, mergeGithubDelivery } from './github-delivery-refusal.js';
import { cleanupGithubMerges } from '../publication/github-merge-result.js';
import { githubDeliverySnapshot } from './github-delivery-snapshot.js';
import * as progress from '../platform/command-progress.js';
import { refreshOtherPrStateLabels } from '../pr/base-labels.js';
import { taskLabelEqual } from '../config/policy.js';
import { writePrStateLabel } from '../pr/state-label.js';
import { deleteDeliveredBranch } from './branch.js';
import * as deliveryRecord from './github-delivery-record.js';
import * as mergeVerification from './github-delivery-verification.js';
import { retirePublications } from '../publication/state.js';
import { readyDependents } from '../task/dependencies.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import * as githubProcess from '../github/process.js';
import { z } from 'zod';
import { github, type ReadinessConfig } from '../pr/observation.js';
import type { PublicationObservations } from '../pr/status.js';
import { confirmPrCheck, prCheck, prStatus } from '../pr/status.js';

import type { DeliveryForge } from './forge.js';
import { publishDeliveryOutcome } from '../publication/github-issue-outcome.js';
import { deliveryTiming } from './timing.js';

/** GitHub operations retain their independent observation/write/readback boundaries. */
const deliveryIssueSchema = z.object({ state: z.string(), body: z.string() });

export function githubDelivery(settings: ReadinessConfig, pr: number, observations: PublicationObservations = { ci: new Map(), briefs: new Map() }): DeliveryForge {
  const root = `repos/${settings.repository}`;
  const timing = deliveryTiming(settings, pr, observations);
  return {
    readiness: () => prepareGithubDelivery(settings, pr, observations, timing.observe),
    freshness: head => {
      const candidate = mergeVerification.prepareDeliveryMerge(settings, pr, head, observations.batchFreshness);
      observations.beforeBatchMerge?.();
      const carry = observations.ci.get(head)?.cleanBase;
      if (carry) requireCarriedCi(settings, pr, head, carry);
      timing.start(head, candidate);
    },
    merge: head => {
      if (settings.installation) requireCooperativePr(settings.installation, pr, settings.issue);
      return mergeGithubDelivery(settings, pr, head);
    },
    pull: () => observeDeliveryPull(settings, pr),
    verification: pull => mergeVerification.verifyDeliveryMerge(settings, pr, pull),
    confirmed: (pull, verification) => timing.confirm(pull.mergeCommit, verification),
    cleanup: head => { if (settings.delivery.freshness === 'merge-result') cleanupGithubMerges(settings.repository, undefined, pr); return deleteDeliveredBranch(settings.repository, head); },
    issue: () => deliveryIssueSchema.parse(github(`${root}/issues/${settings.issue}`)),
    close: () => {
      if (settings.installation) requireCooperativePr(settings.installation, pr, settings.issue);
      githubProcess.githubExec('gh', ['issue', 'close', String(settings.issue), '--repo', settings.repository], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    },
    record: (sha, body, merge) => recordDelivery(settings, pr, sha, body, merge),
    labels: (base, replay) => refreshDeliveredLabels(settings, pr, base, observations.scopedDelivery, replay),
    dependents: () => observations.scopedDelivery ? { promoted: [], deferred: [], discoveryError: null } : readyDependents(settings),
  };
}

function recordDelivery(settings: ReadinessConfig, pr: number, sha: string, beforeBody: string, merge?: string | null) {
  const recorded = deliveryRecord.writeDeliveryState(settings, beforeBody, (state, at) => {
    if (state.delivery?.pr === pr && state.delivery.sha === sha) return false;
    state.delivery = { ...state.delivery, pr, sha, at };
    return true;
  });
  if (merge) publishDeliveryOutcome(settings, recorded, pr, sha, merge);
}

function observeDeliveryPull(settings: ReadinessConfig, pr: number) {
  const pull = deliveryPullResponse.parse(github(`repos/${settings.repository}/pulls/${pr}`));
  requireGithubIdentity('pull request number', pull.number, pr);
  return { ...pull, mergeCommit: pull.merge_commit_sha };
}

function prepareGithubDelivery(settings: ReadinessConfig, pr: number, observations: PublicationObservations, observeTiming: (head: string) => void) {
  const snapshot = observeReadyDelivery(settings, pr, observations);
  Object.assign(observations, { candidate: snapshot.facts, writerVerified: true });
  const current = snapshot.facts.pull.merged && snapshot.ci?.cleanBase
    ? ciSnapshot(settings, { sha: snapshot.head.sha, mode: 'head' }) : snapshot.ci;
  const carried = cleanBaseCi(settings, snapshot.facts, current);
  const ci = carried ?? current;
  if (ci) observations.ci.set(snapshot.facts.pull.head.sha, ci);
  observeTiming(snapshot.head.sha);
  const before = { ...snapshot.facts.pull, base: { ref: snapshot.facts.pull.base!.ref! }, head: snapshot.head };
  if (before.merged && settings.delivery.freshness !== 'head-contains-base') {
    requireMergedEvidence(settings, snapshot.facts);
    return before;
  }
  if (before.merged && carried) {
    const facts = snapshot.facts;
    const historical = { ...facts, pull: { ...facts.pull, base: { ...before.base, sha: carried.base_sha } } };
    const blockers = prStatus(settings, historical, carried).blockers;
    if (blockers.length) throw new VerbRefusal(`Merged recovery blocked: ${blockers.map(row => row.criterion + ': ' + row.next).join('; ')}`);
    observations.candidate = historical;
    return { ...before, mergeCommit: before.merge_commit_sha };
  }
  let checked = prCheck(settings, pr, before.head.sha, observations);
  observeTiming(before.head.sha);
  if (checked.criteriaReady && checked.published && checked.changed) checked = confirmPrCheck(settings, pr, checked);
  writePrStateLabel(settings, pr, checked.stateLabel);
  if (!checked.ready) throw new VerbRefusal(`Delivery blocked: ${checked.blockers.map(b => b.criterion + ': ' + b.next).join('; ')}`);
  return before;
}

function observeReadyDelivery(settings: ReadinessConfig, pr: number, observations?: PublicationObservations) {
  let snapshot = githubDeliverySnapshot(settings, pr, observations?.ci);
  const pull = snapshot.facts.pull;
  if (!pull.merged) requireWorkflowScope(settings, pr, snapshot.workflowSafe, snapshot);
  if (!pull.merged && (pull.draft || pull.state !== 'open')) throw new VerbRefusal('Delivery requires an open, ready PR');
  if (retirePublications(settings, settings.issue, false, snapshot.issueBody, snapshot.facts.pull)) snapshot = githubDeliverySnapshot(settings, pr, observations?.ci);
  return snapshot;
}

function refreshDeliveredLabels(settings: ReadinessConfig, pr: number, base: string, scoped?: boolean, replay?: boolean) {
  const issueError = issueLabelRefresh(settings, replay);
  if (scoped) return issueError;
  try {
    progress.commandPhase('base-labels');
    refreshOtherPrStateLabels(settings, pr, base);
    return issueError;
  } catch (error) {
    if (!(error instanceof VerbRefusal)) throw error;
    return issueError ?? { target: 'prs' as const, message: error.message };
  }
}

function issueLabelRefresh(settings: ReadinessConfig, replay?: boolean) {
  progress.commandPhase('issue-label');
  try {
    removeDeliveredIssueLabels(settings, replay);
    return null;
  } catch {
    return { target: 'issue' as const, message: 'Delivered issue label removal could not be verified' };
  }
}

const deliveredIssueLabels = deliveryIssueSchema.extend({ labels: z.array(z.object({ name: z.string() })) });

function removeDeliveredIssueLabels(settings: ReadinessConfig, replay?: boolean) {
  const configured = [settings.policy?.taskReadyLabel, settings.issueStateLabels?.['in-progress']?.name];
  if (!configured.some(Boolean)) return;
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
  const observe = () => deliveredIssueLabels.parse(github(endpoint));
  const issue = observe();
  if (issue.state !== 'closed') return;
  const managed = ({ name }: { name: string }) => configured.some(label => label !== undefined && taskLabelEqual(name, label));
  if (settings.policy?.labelPrefix) return removeScopedDeliveryLabels(settings, managed, replay);
  const labels = issue.labels.filter(managed);
  for (const { name } of labels) {
    try {
      githubProcess.githubExec('gh', ['api', `${endpoint}/labels/${encodeURIComponent(name)}`, '--method', 'DELETE'], {
        encoding: 'utf8', timeout: 30000,
      });
    } catch { /* Reconcile membership below even if DELETE failed or its response was lost. */ }
  }
  if (labels.length && observe().labels.some(managed)) throw new VerbRefusal('Delivered issue label removal could not be verified');
}

function removeScopedDeliveryLabels(settings: ReadinessConfig, managed: (row: { name: string }) => boolean, replay?: boolean) {
  const { repository, issue, policy } = settings;
  if (!replay) syncCooperativeMarkers(policy!, repository, issue, false);
  const labels = requireIssueOwnership(policy!, repository, issue)!;
  const route = scopedLabel(policy!.labelPrefix, managedRoutingLabel);
  if (!labels.some(label => taskLabelEqual(label.name, route))) throw new VerbRefusal('Delivered issue is missing its managed routing marker');
  const active = scopedLabel(policy!.labelPrefix, activeRoutingLabel);
  const remove = labels.filter(label => managed(label) || taskLabelEqual(label.name, active)).map(label => label.name);
  if (remove.length) targetedLabels(repository, issue, [], remove);
  requireIssueOwnership(policy!, repository, issue);
}

function requireMergedEvidence(settings: ReadinessConfig, facts: Parameters<typeof prStatus>[1]) {
  const missing = prStatus(settings, facts).rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed'
    && !settings.outcomes.some(outcome => outcome.id === row.id && outcome.source === 'ci'));
  if (missing.length) throw new VerbRefusal(`Merged recovery blocked: ${missing.map(row => row.id + ': ' + row.next).join('; ')}`);
}
