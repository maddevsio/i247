import { githubDeliverySnapshot } from './github-delivery-snapshot.js';
import * as progress from '../cli/command-progress.js';
import { refreshOtherPrStateLabels } from '../pr/pr-base-labels.js';
import { syncIssueStateLabel, writePrStateLabel } from '../pr/pr-state-label.js';
import { deleteDeliveredBranch } from '../delivery/delivery-branch.js';
import { readBodyState, replaceBodyState } from './github-body.js';
import { historyProtection } from '../runtime/history-protection.js';
import { retirePublications } from '../publication/publication-state.js';
import { readyDependents } from '../task/task-dependencies.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import * as githubProcess from './github-process.js';
import { z } from 'zod';
import { github, verifyBodyWriter, type ReadinessConfig } from '../pr/pr-observation.js';
import type { PublicationObservations } from '../pr/pr-status.js';
import { confirmPrCheck, prCheck } from '../pr/pr-status.js';

import { verifyDeliveryFreshness } from '../delivery/delivery-freshness.js';
import type { DeliveryForge } from '../delivery/delivery-forge.js';

/** GitHub operations retain their independent observation/write/readback boundaries. */
export function githubDelivery(settings: ReadinessConfig, pr: number, observations?: PublicationObservations): DeliveryForge {
  const root = `repos/${settings.repository}`;
  return {
    readiness: () => prepareGithubDelivery(settings, pr, observations),
    freshness: head => verifyDeliveryFreshness(settings, pr, head),
    merge: head => { githubProcess.githubExec('gh', ['pr', 'merge', String(pr), '--repo', settings.repository, '--squash', '--match-head-commit', head], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }); },
    pull: () => observeDeliveryPull(settings, pr),
    cleanup: head => deleteDeliveredBranch(settings.repository, head),
    issue: () => z.object({ state: z.string(), body: z.string() }).parse(github(`${root}/issues/${settings.issue}`)),
    close: () => { githubProcess.githubExec('gh', ['issue', 'close', String(settings.issue), '--repo', settings.repository], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }); },
    record: (sha, body) => recordDelivery(settings, pr, sha, root, body),
    labels: base => refreshDeliveredLabels(settings, pr, base),
    dependents: () => readyDependents(settings),
  };
}

function recordDelivery(settings: ReadinessConfig, pr: number, sha: string, root: string, beforeBody: string) {
  const endpoint = `${root}/issues/${settings.issue}`;
  const state = readBodyState(beforeBody, `https://github.com/${settings.repository}/issues/${settings.issue}`)!;
  if (state.delivery?.pr !== pr || state.delivery.sha !== sha) {
    state.delivery = { ...state.delivery, pr, sha: sha, at: new Date().toISOString() };
    state.version++;
    state.updatedAt = state.delivery.at;
    const body = replaceBodyState(beforeBody, state, settings.metadataBudgetBytes, undefined, historyProtection(settings, state));
    verifyBodyWriter(settings);
    if (z.object({ body: z.string() }).parse(github(endpoint)).body !== beforeBody) throw new VerbRefusal('Issue changed before delivery record; retry deliver');
    github(endpoint, { body });
    if (z.object({ body: z.string() }).parse(github(endpoint)).body !== body) throw new VerbRefusal('Delivery record readback mismatch; retry deliver');
  }
}

function observeDeliveryPull(settings: ReadinessConfig, pr: number) {
  return z.object({ number: z.literal(pr), base: z.object({ ref: z.string() }), merged: z.boolean(), draft: z.boolean(), state: z.string(), head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/), ref: z.string(), repo: z.object({ full_name: z.string() }) }) }).parse(github(`repos/${settings.repository}/pulls/${pr}`));
}

function prepareGithubDelivery(settings: ReadinessConfig, pr: number, observations?: PublicationObservations) {
  const snapshot = observeReadyDelivery(settings, pr, observations);
  observations = { ci: new Map(), briefs: new Map(), ...observations, candidate: snapshot.facts, writerVerified: true };
  if (snapshot.ci) observations.ci.set(snapshot.facts.pull.head.sha, snapshot.ci);
  const before = { ...snapshot.facts.pull, base: { ref: snapshot.facts.pull.base!.ref! }, head: snapshot.head };
  if (before.merged && settings.delivery.freshness !== 'head-contains-base') return before;
  let checked = prCheck(settings, pr, before.head.sha, observations);
  if (checked.criteriaReady && checked.published && checked.changed) checked = confirmPrCheck(settings, pr, checked);
  writePrStateLabel(settings, pr, checked.stateLabel);
  if (!checked.ready) throw new VerbRefusal(`Delivery blocked: ${checked.blockers.map(b => b.criterion + ': ' + b.next).join('; ')}`);
  return before;
}

function observeReadyDelivery(settings: ReadinessConfig, pr: number, observations?: PublicationObservations) {
  if (observations?.candidate) retirePublications(settings, settings.issue);
  let snapshot = githubDeliverySnapshot(settings, pr, observations?.ci);
  const pull = snapshot.facts.pull;
  if (!pull.merged && (pull.draft || pull.state !== 'open')) throw new VerbRefusal('Delivery requires an open, ready PR');
  if (!observations?.candidate && retirePublications(settings, settings.issue)) snapshot = githubDeliverySnapshot(settings, pr, observations?.ci);
  return snapshot;
}

function refreshDeliveredLabels(settings: ReadinessConfig, pr: number, base: string) {
  let target: 'issue' | 'prs' = 'issue';
  try {
    progress.commandPhase('issue-label');
    syncIssueStateLabel(settings);
    target = 'prs';
    progress.commandPhase('base-labels');
    refreshOtherPrStateLabels(settings, pr, base);
    return null;
  } catch (error) {
    if (!(error instanceof githubProcess.GithubTransient)) throw error;
    return { target, message: error.message };
  }
}
