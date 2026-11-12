import { observeDeliveryBlocker, priorityPolicy } from './task-priority.js';
import { bindTaskCheckout } from './task-checkout.js';
import * as taskCleanup from './task-cleanup.js';

import { admissionRefusal } from './task-state.js';
import type { PublicationObservations } from './pr-status.js';
import { issueRequirements } from './task-observation.js';
import { currentDecision, readBodyState, refusePendingPublication } from './github-body.js';
import { retirePublications, supersedePublications } from './publication-state.js';
import { validateNotesLength } from './decision-notes.js';
import { decisionsFor, validateDecisionNotes } from './decisions.js';
import * as githubProcess from './github-process.js';
import { readyTask } from './task-dependencies.js';
import { GithubReserve, VerbRefusal } from './verb-refusal.js';
import { agentAlias, assignmentAlias } from './agent-alias.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { authorize, type Actor } from './authorization.js';
import type { FactoryConfig } from './config.js';
import { updateGithubTask, recordGithubDecision, finishGithubCommand } from './github-update.js';
import { github, observePr, observePull, verifyBodyWriter, readinessForIssue } from './pr-observation.js';
import { ciSnapshot } from './ci.js';
import { deliverCandidate, publishReviewComment } from './verb-publication.js';

const text = z.string().trim().min(1).max(4096);
const positive = z.number().int().positive().safe();
const base = { projectId: text, issue: positive };
const verbInput = z.discriminatedUnion('command', [
  z.strictObject({ ...base, command: z.literal('task-assign'), targetRole: text, targetSession: text }),
  z.strictObject({ ...base, command: z.literal('task-release'), targetRole: text }),
  z.strictObject({ ...base, command: z.literal('task-reconcile') }),
  z.strictObject({ ...base, command: z.literal('task-start') }),
  z.strictObject({ ...base, command: z.literal('task-ready') }),
  z.strictObject({ ...base, command: z.literal('task-cleanup') }),
  z.strictObject({ ...base, command: z.literal('task-result'), pr: positive, summary: text }),
  z.strictObject({ ...base, command: z.literal('review'), pr: positive, verdict: text, notes: z.string() }),
  z.strictObject({ ...base, command: z.literal('decide'), pr: positive, verdict: text, notes: z.string() }),
  z.strictObject({ ...base, command: z.literal('deliver'), pr: positive }),
]);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Meaning-only operations reuse the canonical publishers and their durable retry receipts. */
export function runTaskVerb(config: FactoryConfig, actor: Actor, raw: unknown, progress?: (message: string) => void, observations: PublicationObservations = { ci: new Map(), briefs: new Map() }, checkout?: string) {
  const input = verbInput.parse(raw);
  if (input.command === 'task-cleanup') return taskCleanup.cleanupTask(config, actor, input.projectId, input.issue, checkout);
  const decision = (input.command === 'review' || input.command === 'decide');
  authorize(config, actor, decision ? 'github.decision' : 'github.update');
  const coordinator = ['task-assign', 'task-release', 'deliver', 'task-ready'].includes(input.command);
  if (coordinator && actor.role !== config.topology.coordinator) throw new VerbRefusal('Only coordinator may assign, release, deliver or mark ready');
  if (input.command === 'task-start' || input.command === 'task-result') authorize(config, actor, 'work.submit');
  const contract = Object.hasOwn(config.projects, input.projectId) ? config.projects[input.projectId].githubReadiness : undefined;
  if (!contract) throw new Error('Project has no GitHub BODY contract');
  const project = config.projects[input.projectId];
  if ('notes' in input) validateNotesLength(input.notes, project.policy.decisionNotesCharacters);
  const settings = readinessForIssue({ ...contract, root: project.root, policy: project.policy }, input.issue);
  const policies = decisionsFor(settings);
  const purpose = Object.keys(policies).find(p => policies[p].roles.includes(actor.role));
  const policy = purpose ? policies[purpose] : undefined;
  const endpoint = `repos/${settings.repository}/issues/${input.issue}`;
  const { labels, ...issue } = z.object({ number: positive, body: z.string(), html_url: z.url(), labels: z.array(z.object({ name: z.string() })) }).parse(github(endpoint));
  if (issue.number !== input.issue) throw new Error('GitHub returned another issue');
  if (input.command === 'task-assign' && !Object.values(policies).some(p => p.roles.includes(input.targetRole))) {
    const refusal = admissionRefusal(labels.map(l => l.name), settings.policy);
    if (refusal) throw new VerbRefusal(refusal);
  }
  const state = readBodyState(issue.body, issue.html_url);
  const candidateFacts = decision && 'pr' in input ? observePr(settings, input.pr, issue) : undefined;
  supersedePublications(settings, state, candidateFacts ? number => number === candidateFacts.pull.number ? candidateFacts.pull : observePull(settings, number) : undefined, issue.body);
  if (input.command === 'task-ready') {
    refusePendingPublication(state, undefined, actor);
    const result = readyTask(settings, input.issue);
    return { command: input.command, alias: `Issue #${input.issue}`, result, next: `Ready: #${input.issue}` };
  }

  if (input.command === 'deliver') {
    const blocker = observeDeliveryBlocker(config.projects[input.projectId], labels.map(label => label.name));
    if (blocker) throw new VerbRefusal(blocker);
    refusePendingPublication(state, undefined, actor);
    if (!state?.assignment?.active || !state.requests.some(r => r.publication?.pr === input.pr && r.publication.status === 'published')) throw new VerbRefusal('Delivery requires a published candidate for this issue');
    const delivery = deliverCandidate(settings, input.pr, observations);
    const deferred = delivery.deferred.map(item => ({ ...item, command: `make task-ready PROJECT=${input.projectId} ROLE=${actor.role} SESSION=${actor.sessionId} ISSUE=${item.issue}` }));
    return { ...delivery, deferred, next: delivery.next + deferred.map(item => `; promotion deferred: #${item.issue} (${item.reason}); retry: ${item.command}`).join('') + (delivery.discoveryError ? `; dependent promotion discovery deferred: ${delivery.discoveryError}; retry: make deliver PROJECT=${input.projectId} ROLE=${actor.role} SESSION=${actor.sessionId} ISSUE=${input.issue} PR=${input.pr}` : ''), alias: agentAlias(actor.role, input.issue, state.assignment!.workCycle) };
  }
  const assignment = decision ? state?.decisionAssignments.find(a => a.active && a.role === actor.role && a.sessionId === actor.sessionId) : state?.assignment;
  if (!coordinator && (!assignment?.active || assignment.role !== actor.role || assignment.sessionId !== actor.sessionId)) throw new VerbRefusal('Current owned assignment required');
  if (input.command === 'review' || input.command === 'decide') {
    if (!policy || (input.command === 'review' && purpose !== 'review')) throw new VerbRefusal('Decision recorded no current-cycle review criterion or configured purpose for this role');
    validateDecisionNotes(policy, input.verdict, input.notes);
  }
  if (['task-start', 'task-result', 'review', 'decide'].includes(input.command)) bindTaskCheckout(settings.repository, input.issue, assignment!.id, actor, checkout, candidateFacts?.pull.head.sha);
  const pull = candidateFacts?.pull ?? ('pr' in input ? z.object({ number: positive, html_url: z.url(), head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) }).parse(github(`repos/${settings.repository}/pulls/${input.pr}`)) : null);
  if (pull && 'pr' in input && pull.number !== input.pr) throw new Error('GitHub returned another PR');
  if (decision) progress?.(`${input.command}: recording decision and observing candidate readiness...\n`);
  // Assignment receipts keep their derived target ID; find retries by the semantic fingerprint.
  if (pull) {
    for (const receipt of state!.requests) {
      if (!receipt.publication) continue;
      const originalHead = receipt.publication.sha;
      const originalSemantic = hash({ actor, input: { ...input, command: decision && purpose === 'review' ? 'review' : input.command }, head: originalHead, generation: assignment!.id });
      if ((receipt.id.startsWith(`verb-${originalSemantic}-`) || receipt.id.startsWith(`comment-verb-${originalSemantic}-`)) && originalHead !== pull.head.sha) {
        throw new VerbRefusal(`head changed since the original request (${originalHead} → ${pull.head.sha}); re-check the new head`);
      }
    }
  }
  if (decision && (!state?.progress || state.progress.sha !== pull!.head.sha || state.progress.requirementsHash !== state.requirements.hash)) throw new VerbRefusal(`no task-result for ${pull!.head.sha}; wait for the implementer`);
  const semantic = hash({ actor, input: { ...input, command: decision && purpose === 'review' ? 'review' : input.command }, head: pull?.head.sha, ...(input.command === 'task-reconcile' ? { requirements: createHash('sha256').update(issueRequirements(issue.body)).digest('hex') } : {}), generation: coordinator ? null : assignment!.id });
  const prefix = `verb-${semantic}-`;
  const candidate = state?.requests.findLast(r => r.id.startsWith(prefix));
  const target = 'targetRole' in input ? [state?.assignment, ...state?.decisionAssignments ?? []].find(a => a?.active && a.role === input.targetRole) : null;
  const retained = input.command === 'task-assign' && (!target || target.id !== candidate?.id) ? undefined : input.command === 'task-release' && target ? undefined : candidate;
  if (retained && (retained.publication?.status === 'superseded' || state!.requests.some(r => r.id === `comment-${retained.id}` && r.publication?.status === 'superseded'))) {
    retirePublications(settings, input.issue);
    throw new VerbRefusal(`Publication superseded; re-check current requirements and run make task-reconcile PROJECT=${input.projectId} ROLE=<owner-role> SESSION=<assigned-thread> ISSUE=${input.issue}`);
  }
  const requestId = retained?.id ?? prefix + hash(state?.version ?? 0).slice(0, 12);
  const common = { projectId: input.projectId, issue: input.issue, requestId, expectedVersion: state?.version ?? 0 };
  if (candidateFacts) Object.assign(observations, { candidate: candidateFacts, issue });
  if (decision) { verifyBodyWriter(settings); observations.writerVerified = true; }
  const publish = (operation: unknown) => decision ? recordGithubDecision(config, actor, operation, observations, false) : updateGithubTask(config, actor, operation, undefined, observations);
  let operation: unknown;
  if (retained) {
    operation = { projectId: input.projectId, issue: input.issue, requestId, action: 'retry' };
  } else if (input.command === 'task-reconcile') {
    if (state!.requirements.hash === createHash('sha256').update(issueRequirements(issue.body)).digest('hex')) throw new VerbRefusal('Requirements have not changed');
    operation = { ...common, action: 'reconcile' };
  } else if (input.command === 'task-assign') {
    const core = githubProcess.githubCore();
    const reserve = config.projects[input.projectId].capacity.github.reserve;
    if (core && core.remaining < reserve && !priorityPolicy(config.projects[input.projectId].priorities, labels.map(label => label.name))?.useCapacityReserve) throw new GithubReserve(`GitHub reserve: ${core.remaining} left < ${reserve}, resets ${core.resets_at.slice(11, 16)}`);
    const purpose = Object.keys(policies).find(p => policies[p].roles.includes(input.targetRole));
    if (purpose && !state?.assignment?.active) throw new VerbRefusal('Active primary assignment required before decision assignment');
    operation = { ...common, action: purpose ? 'assign-decision' : 'assign', ...(purpose ? { purpose } : {}), targetId: requestId,
      targetOwner: agentAlias(input.targetRole, input.issue, purpose ? state!.assignment!.workCycle : (state?.assignment?.workCycle ?? 0) + 1, purpose ? state!.decisionAssignments.filter(a => a.role === input.targetRole && a.workCycle === state!.assignment!.workCycle).length + 1 : 1), targetRole: input.targetRole, targetSession: input.targetSession, targetReference: `t3-thread://${config.t3?.environmentId ? `v2/${encodeURIComponent(config.t3.environmentId)}/` : 'thread/'}${encodeURIComponent(input.targetSession)}`,
      scope: settings.outcomes.filter(row => !purpose || (policies[purpose].criterion ? row.id === policies[purpose].criterion : row.source === (purpose === 'review' ? 'review' : 'decision'))).map(row => row.id) };
  } else if (input.command === 'task-release') {
    const matches = [state?.assignment, ...state?.decisionAssignments ?? []].filter(a => a?.active && a.role === input.targetRole);
    if (matches.length !== 1) throw new VerbRefusal('Exactly one active assignment of the requested role required');
    operation = { ...common, action: 'release', assignmentId: matches[0]!.id, workCycle: matches[0]!.workCycle, disposition: 'stopped', reason: 'Coordinator released current role assignment', reference: issue.html_url };
  } else {
    if (input.command === 'task-start') {
      operation = { ...common, action: 'start', assignmentId: assignment!.id, workCycle: assignment!.workCycle,
        facts: { input: issue.html_url, output: 'Assigned scoped result', resources: [issue.html_url], checkpointDue: null, wait: null, next: 'Implement and publish task-result' } };
    } else if (input.command === 'task-result') {
      const ci = ciSnapshot(config, { project: input.projectId, sha: pull!.head.sha, pr: String(input.pr) });
      observations.ci.set(pull!.head.sha, ci);
      const evidence = [pull!.html_url, ...(ci.status === 'success' ? [ci.run!.html_url] : [])];
      operation = { ...common, action: 'progress', pr: input.pr, workCycle: assignment!.workCycle, progress: { sha: pull!.head.sha, reason: input.summary,
        next: 'Independent review and acceptance of this candidate', trigger: 'Current candidate decision', evidence, slices: [],
        outcomes: settings.outcomes.filter(row => row.source === 'result' && assignment!.scope.includes(row.id)).map(row => ({ id: row.id, verdict: 'passed', summary: input.summary, evidence })) } };
    } else {
      operation = { ...common, action: 'record', assignmentId: assignment!.id, purpose: purpose!, pr: input.pr, sha: pull!.head.sha,
        workCycle: assignment!.workCycle, scope: assignment!.scope, verdict: input.verdict === policy!.verdicts.positive ? 'passed' : 'failed', evidence: [pull!.html_url], reason: input.notes.trim().slice(0, 500) };
    }
  }
  try {
    if (retained && decision && state?.requests.some(r => r.id === `comment-${requestId}` && r.publication?.status === 'pending')) {
      recordGithubDecision(config, actor, { projectId: input.projectId, issue: input.issue, requestId: `comment-${requestId}`, action: 'retry' });
      delete observations.issue;
      delete observations.candidate;
    }
    let result = publish(operation);
    if (input.command === 'review' || input.command === 'decide') {
      const recorded = readBodyState((observations.issue ?? z.object({ body: z.string() }).parse(github(endpoint))).body, issue.html_url);
      const coversPurpose = settings.outcomes.some(row => (policy!.criterion ? row.id === policy!.criterion : row.source === (purpose === 'review' ? 'review' : 'decision'))
        && currentDecision(recorded, purpose!, row.id, pull!.head.sha, policy!.roles)?.id === requestId);
      if (!coversPurpose) {
        throw new VerbRefusal(`Decision recorded no current-cycle ${purpose} criterion; release and reassign the decision scope`);
      }
      const reference = publishReviewComment(settings, input.pr, pull!.head.sha, input.verdict, input.notes, requestId, policy!.marker, observations);
      const latest = readBodyState((observations.issue ?? z.object({ body: z.string() }).parse(github(endpoint))).body, issue.html_url)!;
      const linkId = `comment-${requestId}`;
      result = recordGithubDecision(config, actor, latest.requests.some(r => r.id === linkId)
        ? { projectId: input.projectId, issue: input.issue, requestId: linkId, action: 'retry' }
        : { ...common, expectedVersion: latest.version, requestId: linkId, action: 'link-comment', decisionId: requestId, reference }, observations);
    }
    if (decision) finishGithubCommand(settings, requestId, 0, observations);
    const assignedState = input.command === 'task-assign' ? readBodyState(z.object({ body: z.string() }).parse(github(endpoint)).body, issue.html_url)! : state!;
    const alias = input.command === 'task-assign' ? assignmentAlias(input.issue, [assignedState.assignment, ...assignedState.decisionAssignments].find(a => a?.active && a.role === input.targetRole)!) : coordinator ? agentAlias(actor.role, input.issue, state!.assignment!.workCycle) : assignmentAlias(input.issue, assignment!);
    return { command: input.command, requestId, alias, result, next: input.command === 'task-assign' ? `Title the assigned thread: ${alias}` : (input.command === 'review' || input.command === 'decide') ? (result as { next: string }).next : 'Read task-status for the current owner and next action' };
  } catch (error) {
    if (error instanceof VerbRefusal && !/^(Publication pending:|Canonical write failed or uncertain:)/.test(error.message)) {
      const latest = readBodyState(z.object({ body: z.string() }).parse(github(endpoint)).body, issue.html_url);
      for (const receipt of latest?.requests ?? []) {
        if ((receipt.id === requestId || receipt.id === `comment-${requestId}`) && receipt.command?.finishedAt === null) finishGithubCommand(settings, receipt.id, 2);
      }
    }
    throw error;
  }
}
