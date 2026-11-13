import * as progress from './command-progress.js';
import { refreshOtherPrStateLabels } from './pr-base-labels.js';
import { syncIssueStateLabel, writePrStateLabel } from './pr-state-label.js';
import { deleteDeliveredBranch } from './delivery-branch.js';
import { readBodyState, replaceBodyState } from './github-body.js';
import { historyProtection } from './history-protection.js';
import { retirePublications } from './publication-state.js';
import { readyDependents } from './task-dependencies.js';
import { VerbRefusal } from './verb-refusal.js';
import * as githubProcess from './github-process.js';
import { z } from 'zod';
import { github, githubPages, liveBaseComparison, verifyBodyWriter, type ReadinessConfig } from './pr-observation.js';
import type { PublicationObservations } from './pr-status.js';
import { confirmPrCheck, prCheck } from './pr-status.js';

/** A durable decision receipt precedes this explicitly retryable external publication. */
export function publishReviewComment(settings: ReadinessConfig, pr: number, sha: string, verdict: string, notes: string, requestId: string, marker = 'Review', observations?: PublicationObservations) {
  if (!observations?.candidate) retirePublications(settings, settings.issue);
  const root = `repos/${settings.repository}`;
  const current = z.object({ head: z.object({ sha: z.string() }) }).parse(github(`${root}/pulls/${pr}`));
  if (current.head.sha !== sha) throw new Error('Decision candidate changed before comment publication');
  const user = observations?.writerVerified ? { login: settings.bodyWriter } : z.object({ login: z.string() }).parse(github('user'));
  const body = `${marker}: ${verdict.toUpperCase()} @ ${sha}\n\n${notes}\n\n<!-- ${requestId} -->`;
  const schema = z.object({ html_url: z.url(), body: z.string(), user: z.object({ login: z.string() }) });
  const endpoint = `${root}/issues/${pr}/comments`;
  const exists = () => githubPages(endpoint, schema).find(comment => comment.body === body && comment.user.login === user.login);
  if (!exists()) githubProcess.githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
    encoding: 'utf8', input: JSON.stringify({ body }), timeout: 30000, maxBuffer: 1048576, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const comment = exists();
  if (!comment) throw new Error('Decision comment readback failed; retry the same decide or review command');
  return comment.html_url;
}

/** Published exact-head readiness precedes merge; retries observe external outcomes first. */
export function deliverCandidate(settings: ReadinessConfig, pr: number, observations?: PublicationObservations) {
  const root = `repos/${settings.repository}`;
  const before = prepareDelivery(settings, pr, observations);
  progress.commandPhase('merge');
  if (!before.merged) {
    const base = liveBaseComparison(settings, before.head.sha);
    if (base.behind) throw new VerbRefusal(`Delivery blocked: behind ${base.ref}: merge origin/${base.ref} and resolve conflicts; rerun CI, task-result`);
    githubProcess.githubExec('gh', ['pr', 'merge', String(pr), '--repo', settings.repository, '--squash', '--match-head-commit', before.head.sha], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  const after = observeDeliveryPull(settings, pr);
  if (!after.merged || after.head.sha !== before.head.sha) throw new Error('Merge readback failed or candidate changed; inspect and retry deliver');
  progress.commandPhase('branch-cleanup');
  const branchCleanup = deleteDeliveredBranch(settings.repository, after.head);
  progress.commandPhase('issue-close');
  const issue = () => z.object({ state: z.string(), body: z.string() }).parse(github(`${root}/issues/${settings.issue}`));
  if (issue().state !== 'closed') githubProcess.githubExec('gh', ['issue', 'close', String(settings.issue), '--repo', settings.repository], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = issue();
  if (closed.state !== 'closed') throw new Error('Issue closure readback failed; retry deliver');
  progress.commandPhase('delivery-record');
  recordDelivery(settings, pr, after.head.sha, root, closed.body);
  const refreshError = refreshDeliveredLabels(settings, pr, after.base.ref);
  progress.commandPhase('dependents');
  const { promoted, deferred, discoveryError } = readyDependents(settings);
  return { promoted, deferred, discoveryError, refreshError, branchCleanup, command: 'deliver', requestId: `deliver-${settings.issue}-${pr}-${after.head.sha}`, head: after.head.sha, merged: true, closed: true, next: `${branchCleanup}; report verified merge and issue closure to the coordinator; ready: ${promoted.map(number => '#' + number).join(', ') || 'none'}` };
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

function prepareDelivery(settings: ReadinessConfig, pr: number, observations?: PublicationObservations) {
  progress.commandPhase('readiness');
  if (observations?.candidate) retirePublications(settings, settings.issue);
  const before = observeDeliveryPull(settings, pr);
  if (!before.merged && (before.draft || before.state !== 'open')) throw new VerbRefusal('Delivery requires an open, ready PR');
  let checked = prCheck(settings, pr, before.head.sha, observations);
  if (checked.criteriaReady && checked.published && checked.changed) checked = confirmPrCheck(settings, pr, checked);
  writePrStateLabel(settings, pr, checked.stateLabel);
  if (!checked.ready) throw new VerbRefusal(`Delivery blocked: ${checked.blockers.map(b => b.criterion + ': ' + b.next).join('; ')}`);
  return before;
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
