import { syncIssueStateLabel, writePrStateLabel } from './pr-state-label.js';
import { historyProtection } from './history-protection.js';
import type { HistoryProtection } from './github-history.js';
import { withIssueWriter } from './issue-writer.js';
import { boundHistory } from './github-history.js';
import { earlierDecisionScopes, requireEarlierDecisions, decisionsFor, decisionPermission } from './decisions.js';
import { retirePublications, supersedePublications } from './publication-state.js';
import { rethrowGithubRateLimit } from './github-process.js';
import { VerbRefusal } from './verb-refusal.js';
import * as decisionNotes from './decision-notes.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { authorize, type Actor } from './authorization.js';
import { commandReceipt, finishCommand } from './command-receipt.js';
import { agentAlias, assignmentAlias } from './agent-alias.js';
import { bodyStateSchema, progressSchema, checkpointFactsSchema, currentDecision, refusePendingPublication, pendingPublications, readBodyState, replaceBodyState, type BodyState } from './github-body.js';
import type { PublicationObservations } from './pr-status.js';
import { confirmPrCheck, prCheck, readbackFacts } from './pr-status.js';
import { managedSection } from './markdown-source.js';
import { github, observePull, verifyBodyWriter, readinessForIssue, type ReadinessConfig } from './pr-observation.js';
import { issueRequirements, observeTask } from './task-observation.js';

const text = z.string().trim().min(1).max(4096);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const base = { projectId: text, issue: z.number().int().positive(), expectedVersion: z.number().int().nonnegative(), requestId: text };
const retryInput = z.strictObject({ projectId: text, issue: z.number().int().positive(), requestId: text, action: z.literal('retry') });
const scope = z.array(text).min(1).max(30).refine(v => new Set(v).size === v.length, 'Duplicate scope');
export const githubUpdateInput = z.discriminatedUnion('action', [retryInput,
  z.strictObject({ ...base, action: z.literal('reconcile') }),
  z.strictObject({ ...base, action: z.literal('release'), assignmentId: text, workCycle: z.number().int().positive(), disposition: z.enum(['stopped', 'completed']), reason: text, reference: z.url() }),
  z.strictObject({ ...base, action: z.literal('assign'), targetId: text, targetOwner: text, targetRole: text, targetSession: text, targetReference: z.url().startsWith('t3-thread://'), scope }),
  z.strictObject({ ...base, action: z.literal('progress'), pr: z.number().int().positive(), workCycle: z.number().int().positive(), progress: progressSchema.omit({ at: true, role: true, sessionId: true, assignmentId: true, operationId: true, workCycle: true, requirementsHash: true }) }),
  z.strictObject({ ...base, action: z.literal('start'), assignmentId: text, workCycle: z.number().int().positive(), facts: checkpointFactsSchema }),
  z.strictObject({ ...base, action: z.literal('checkpoint'), assignmentId: text, workCycle: z.number().int().positive(), facts: checkpointFactsSchema, progress: text.nullable() }),
  z.strictObject({ ...base, action: z.literal('assign-decision'), purpose: z.string().regex(/^[a-z][a-z0-9_-]*$/), targetId: text,
    targetOwner: text, targetRole: text, targetSession: text, targetReference: z.url().startsWith('t3-thread://'), scope }),
  z.strictObject({ ...base, action: z.literal('rework'), pr: z.number().int().positive(), workCycle: z.number().int().positive() }),
]);
export const githubDecisionInput = z.discriminatedUnion('action', [retryInput,
  z.strictObject({ ...base, action: z.literal('record'), assignmentId: text, purpose: z.string().regex(/^[a-z][a-z0-9_-]*$/), pr: z.number().int().positive(),
    sha, workCycle: z.number().int().positive(), scope, verdict: z.enum(['passed', 'failed', 'blocked']), evidence: z.array(z.url()).min(1).max(20), reason: decisionNotes.decisionNotesSchema }),
  z.strictObject({ ...base, action: z.literal('revoke'), decisionId: text }),
  z.strictObject({ ...base, action: z.literal('link-comment'), decisionId: text, reference: z.url() }),
]);
type Update = Exclude<z.infer<typeof githubUpdateInput>, { action: 'retry' }>;
type Decision = Exclude<z.infer<typeof githubDecisionInput>, { action: 'retry' }>;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requirements = (body: string) => { const snapshot = issueRequirements(body); return { algorithm: 'sha256' as const, hash: createHash('sha256').update(snapshot).digest('hex'), snapshot }; };

function refreshRequirements(state: BodyState, body: string) {
  const next = requirements(body);
  if (state.requirements.hash !== next.hash) state.requirementsHistory.push({ requirements: state.requirements, reference: state.issue, at: state.updatedAt });
  state.requirements = { ...state.requirements, ...next };
}

function owned(state: BodyState, actor: Actor) {
  if (!state.assignment?.active || state.assignment.role !== actor.role || state.assignment.sessionId !== actor.sessionId) throw new Error('Active GitHub assignment ownership required');
  return state.assignment;
}
function initialState(config: ReadinessConfig, actor: Actor, issue: number, body: string, url: string, now: string, allowAssign: boolean, allowRelease: boolean): BodyState {
  const observed = observeTask(config, issue);
  const assignments = observed.records.filter(r => r.record.kind === 'assignment');
  if (assignments.length > 1) throw new Error('Legacy ownership is ambiguous; no migration');
  const entry = assignments[0];
  const assignment = entry?.record;
  const related = observed.records.filter(r => 'assignmentRequestId' in r.record && r.record.assignmentRequestId === assignment?.requestId && r.record.owner === assignment?.owner && r.record.workCycle === assignment?.workCycle);
  const binding = related.findLast(r => r.record.kind === 'binding-receipt');
  if (assignment?.kind === 'assignment') {
    if (assignment.issue !== url || binding?.record.kind !== 'binding-receipt' || (!allowRelease && (assignment.role !== actor.role || binding.record.threadId !== actor.sessionId))) throw new Error('Legacy migration requires the actual existing owner role/session binding');
  } else if (!allowAssign) throw new Error('Active GitHub assignment ownership required');
  const old = related.findLast(r => r.record.kind === 'requirements-reconcile') ?? entry;
  const oldRequirements = old?.record.kind === 'requirements-reconcile' || old?.record.kind === 'assignment' ? old.record.requirements : null;
  return { schemaVersion: 1, version: 1, issue: url, updatedAt: now, requirements: requirements(body),
    assignment: assignment?.kind === 'assignment' ? { id: assignment.requestId, owner: assignment.owner, role: assignment.role, sessionId: z.object({ threadId: text }).parse(binding!.record).threadId,
      workCycle: assignment.workCycle, scope: ['P8-IMPLEMENTATION'], reference: entry.url, at: entry.timestamp, active: true } : null,
    binding: binding?.record.kind === 'binding-receipt' ? { threadId: binding.record.threadId, link: binding.record.link, reference: binding.url } : null,
    progress: null, decisionAssignments: [], decisions: [], requirementsHistory: oldRequirements ? [{ requirements: oldRequirements, reference: old!.url, at: old!.timestamp }] : [],
    legacy: { disposition: 'historical-provenance-only', references: [...new Set(observed.records.map(r => r.url))] }, requests: [] };
}

const issueResponse = z.object({ number: z.number(), body: z.string(), html_url: z.url() });
type IssueResponse = z.infer<typeof issueResponse>;

function issueBody(before: IssueResponse, state: BodyState, settings: ReadinessConfig, protection: HistoryProtection): string {
  return replaceBodyState(before.body, state, settings.metadataBudgetBytes, body => {
  const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');
  const pending = pendingPublications(state);
  const currentRequirements = requirements(before.body).hash === state.requirements.hash;
  const start = '<!-- project-24-7:execution:start -->';
  const end = '<!-- project-24-7:execution:end -->';
  const lines = [start, '| Field | Current slice status |', '| --- | --- |',
    '| Readiness | ❔ unknown — no automatic ready/merge grant; product acceptance is separate |',
    `| Owner | ${cell(state.assignment?.active ? state.assignment.owner : 'Unassigned')} |`,
    `| Wait | ${cell(currentRequirements ? state.progress?.reason ?? 'Current owner result/decision pending' : 'Requirements changed; explicit reconciliation required')} |`,
    `| Next | ${cell(pending.length ? `Retry the same operation: ${pending.map(r => r.id).join(', ')}` : currentRequirements ? state.progress?.next ?? 'Assigned owner supplies current scoped evidence' : 'Existing owner reconciles current MAIN requirements')} |`,
    `| Publication | ${pending.length ? '⏳ pending — recorded result retained; same request retry required' : 'No pending publication operation'} |`,
    `| Source | ${state.progress?.at ?? state.updatedAt}; historical GitHub report, not live T3 alarm state |`];
  if (state.decisions.length) {
    lines.push('', '| Scope / role | Decision | SHA / cycle |', '| --- | --- | --- |');
    for (const decision of state.decisions) {
      const effective = currentRequirements ? currentDecision(state, decision.purpose, decision.scope[0], decision.sha, decisionsFor(settings)[decision.purpose]?.roles) : null;
      const status = effective?.id === decision.id ? decision.verdict === 'passed' ? '✅ passed' : decision.verdict === 'failed' ? '❌ failed' : '⛔ blocked' : '❔ unknown — stale, revoked or publication pending';
      lines.push(`| ${cell(decision.scope.join(', '))} / ${cell(decision.role)} | ${status}: ${cell(decision.reason)} | ${decision.sha} / ${decision.workCycle} |`);
    }
  }
  lines.push(end);
  const section = managedSection(body, start, end);
  return section ? body.slice(0, section.start) + lines.join('\n') + body.slice(section.end) : lines.join('\n') + '\n\n' + body;
  }, protection);
}

function writeIssue(endpoint: string, before: IssueResponse, state: BodyState, settings: ReadinessConfig, observations?: PublicationObservations) {
  const pull = observations?.candidate?.pull;
  supersedePublications(settings, state, pull ? number => number === pull.number ? pull : observePull(settings, number) : undefined, before.body);
  const protection = historyProtection(settings, state, pull);
  boundHistory(state, undefined, protection.heads, false, protection.carried);
  const body = issueBody(before, bodyStateSchema.parse(state), settings, protection);
  return withIssueWriter(settings.repository, settings.issue, () => {
  const preflight = issueResponse.parse(github(endpoint));
  if (JSON.stringify(preflight) !== JSON.stringify(before)) throw new Error(`Issue changed before write: ${readBodyState(preflight.body, preflight.html_url)?.version !== readBodyState(before.body, before.html_url)?.version ? 'issue metadata version' : 'issue body'}; reconcile and explicitly retry`);
  github(endpoint, { body });
  const readback = issueResponse.parse(github(endpoint));
  if (readback.body !== body) throw new Error('BODY readback mismatch; outcome uncertain, inspect before explicit retry');
  if (observations) observations.issue = readback;
  return readback;
  });
}

/** Only fixed diagnostic facts escape; process messages can contain request bodies or credentials. */
function publicationError(error: unknown): Error {
  const detail = error instanceof Error ? error.message + ('stderr' in error ? String(error.stderr) : '') : '';
  const http = /\bHTTP[ :]+([45]\d{2})\b/i.exec(detail);
  if (http) return new VerbRefusal(`GitHub API error (HTTP ${http[1]})`);
  const fact = /^(BODY readback mismatch|Publication readback mismatch|PR facts changed before publication|Publication candidate SHA is stale|Issue changed before write|Publication requirements\/cycle (?:are stale|changed)|Authorized candidate publication did not complete|Confirmed candidate changed)\b/.exec(detail);
  if (fact) {
    const changed = /^(?:PR facts changed before publication|Issue changed before write): ([a-z_, ]+); reconcile and explicitly retry$/.exec(detail);
    const names = changed?.[1].split(', ').filter(name => ['head', 'body', 'draft', 'state', 'merged', 'merge_commit_sha', 'number', 'html_url', 'user', 'issue', 'checks', 'reviews', 'ci', 'issue metadata version', 'issue body'].includes(name));
    return new VerbRefusal(`Publication error: ${fact[1]}${names?.length ? ': ' + names.join(', ') : ''}`);
  }
  const kind = error instanceof Error && /^(Error|TypeError|SyntaxError|RangeError|ZodError)$/.test(error.name) ? error.name : 'Unknown error';
  return new VerbRefusal(`${kind}: publication failed; no safe diagnostic fact available`);
}

function finishPublication(settings: ReadinessConfig, endpoint: string, requestId: string, changed: boolean, observations?: PublicationObservations, readback?: IssueResponse) {
  let observed = readback ?? issueResponse.parse(github(endpoint));
  let state = readBodyState(observed.body, observed.html_url)!;
  let receipt = state.requests.find(r => r.id === requestId)!;
  if (!receipt.publication) return { changed, status: 'recorded', version: state.version, url: observed.html_url };
  try {
    if (state.requirements.hash !== requirements(observed.body).hash || state.assignment?.workCycle !== receipt.publication.workCycle) throw new Error('Publication requirements/cycle are stale');
    if (receipt.publication.error !== null) {
      receipt.publication.error = null; state.version++; state.updatedAt = new Date().toISOString();
      observed = writeIssue(endpoint, observed, state, settings, observations);
    }
    // Keep the last verified PR projection until confirmation renders this canonical receipt.
    const published = prCheck(settings, receipt.publication.pr, receipt.publication.sha, observations);
    if (!published.published || published.head !== receipt.publication.sha) throw new Error('Authorized candidate publication did not complete');
    // The canonical issue readback remains owned here; writeIssue preflights it before mutation.
    state = readBodyState(observed.body, observed.html_url)!;
    receipt = state.requests.find(r => r.id === requestId)!;
    if (receipt.publication!.status === 'published' && !published.changed) {
      writePrStateLabel(settings, receipt.publication!.pr, published.stateLabel);
      return { changed, status: 'published', version: state.version, url: observed.html_url, head: published.head, retryRef: requestId, ready: published.ready, complete: published.ready, blockers: published.blockers, next: published.blockers.map(b => b.next).join('; ') || 'Delivery ready' };
    }
    receipt.publication!.status = 'published'; receipt.publication!.error = null;
    state.version++; state.updatedAt = new Date().toISOString();
    writeIssue(endpoint, observed, state, settings, observations);
    const confirmed = confirmPrCheck(settings, receipt.publication!.pr, published, state);
    if (observations) observations.candidate = confirmed[readbackFacts];
    writePrStateLabel(settings, receipt.publication!.pr, confirmed.stateLabel);
    const blockers = confirmed.blockers.filter(b => b.criterion !== 'Incoming required table was missing/stale; truthful table now published');
    return { changed: changed || published.changed || confirmed.changed, status: 'published', version: state.version, url: observed.html_url, head: published.head, retryRef: requestId, ready: blockers.length === 0, complete: blockers.length === 0, blockers, next: blockers.map(b => b.next).join('; ') || 'Delivery ready' };
  } catch (error) {
    rethrowGithubRateLimit(error);
    const failure = publicationError(error);
    const reason = failure.message;
    try {
      const latest = issueResponse.parse(github(endpoint));
      const retained = readBodyState(latest.body, latest.html_url)!;
      const pending = retained.requests.find(r => r.id === requestId)!.publication!;
      pending.status = 'pending'; pending.error = reason;
      retained.version++; retained.updatedAt = new Date().toISOString();
      writeIssue(endpoint, latest, retained, settings, observations);
    } catch (error) {
      rethrowGithubRateLimit(error);
      /* The previously recorded pending receipt remains the recovery source if API is unavailable. */ }
    failure.message = `Publication pending: ${reason}; canonical result preserved. Retry the same command with requestId=${requestId}; no new decision or cycle.`;
    throw failure;
  }
}

/** Preserve the original start through publication failures and explicit same-request retries. */
function finishMutation(settings: ReadinessConfig, endpoint: string, requestId: string, changed: boolean, observations?: PublicationObservations, complete = true, readback?: IssueResponse) {
  const result = finishPublication(settings, endpoint, requestId, changed, observations, readback);
  if (settings.issueStateLabels) {
    const observed = readback ?? issueResponse.parse(github(endpoint));
    const receipt = readBodyState(observed.body, observed.html_url)!.requests.find(r => r.id === requestId)!;
    if (['assign', 'release'].includes(JSON.parse(receipt.operation!).action)) syncIssueStateLabel(settings);
  }
  if (!complete) return result;
  const version = finishGithubCommand(settings, requestId, 0, observations);
  return { ...result, version };
}

/** The verb completes its receipt only after all of its publications have returned. */
export function finishGithubCommand(settings: ReadinessConfig, requestId: string, exit = 0, observations?: PublicationObservations) {
  const endpoint = `repos/${settings.repository}/issues/${settings.issue}`;
  const before = observations?.issue ?? issueResponse.parse(github(endpoint));
  const state = readBodyState(before.body, before.html_url)!;
  const receipt = state.requests.find(entry => entry.id === requestId)!;
  if (!receipt.command || receipt.command.finishedAt !== null) return state.version;
  finishCommand(receipt, new Date().toISOString(), exit);
  state.version++;
  state.updatedAt = receipt.command.finishedAt!;
  writeIssue(endpoint, before, state, settings, observations);
  return state.version;
}

function retryGithub(config: FactoryConfig, actor: Actor, input: z.infer<typeof retryInput>, tool: 'github.update' | 'github.decision', clock: () => Date, observations?: PublicationObservations, complete = true): unknown {
  const settings = config.projects[input.projectId]?.githubReadiness;
  if (!settings) throw new Error('Project has no GitHub BODY contract');
  const issue = issueResponse.parse(github(`repos/${settings.repository}/issues/${input.issue}`));
  const state = readBodyState(issue.body, issue.html_url);
  const receipt = state?.requests.find(r => r.id === input.requestId);
  if (!receipt?.operation || receipt.tool !== tool) throw new Error('Unknown/legacy retry receipt; provide the original request without inventing a new ID');
  const original = JSON.parse(receipt.operation);
  if (original.action === 'retry') throw new Error('Invalid recursive retry receipt');
  return tool === 'github.update' ? updateGithubTask(config, actor, original, clock, observations) : recordGithubDecision(config, actor, original, observations, complete);
}

function runMutation<T extends Update | Decision>(config: FactoryConfig, actor: Actor, raw: unknown,
  tool: 'github.update' | 'github.decision', schema: z.ZodType<T | z.infer<typeof retryInput>>,
  operation: (input: T, state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date = () => new Date(), observations?: PublicationObservations, complete = true): unknown {
  authorize(config, actor, tool);
  const input = schema.parse(raw);
  if (input.action === 'retry') return retryGithub(config, actor, input, tool, clock, observations, complete);
  return mutate(config, actor, input, (state, settings, now) => operation(input as T, state, settings, now), clock, observations, complete);
}

export function recordGithubDecision(config: FactoryConfig, actor: Actor, raw: unknown, observations?: PublicationObservations, complete = true): unknown {
  return runMutation(config, actor, raw, 'github.decision', githubDecisionInput, decisionOperation(config, actor, observations), undefined, observations, complete);
}

function decisionOperation(config: FactoryConfig, actor: Actor, observations?: PublicationObservations) {
  return (input: Decision, state: BodyState, settings: ReadinessConfig, now: string) => {
    if (input.action === 'revoke' || input.action === 'link-comment') {
      const decision = state.decisions.find(d => d.id === input.decisionId);
      if (!decision || decision.role !== actor.role || decision.sessionId !== actor.sessionId) throw new Error('Own decision required for revocation');
      authorize(config, actor, decisionPermission(settings, decision.purpose));
      if (input.action === 'link-comment') {
        const head = observations?.candidate?.pull ?? z.object({ head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${decision.pr}`));
        if (currentDecision(state, decision.purpose, decision.scope[0], head.head.sha, decisionsFor(settings)[decision.purpose]?.roles.filter(role => role === actor.role))?.id !== decision.id) throw new Error('Current owned decision required for comment evidence');
        decision.evidence = [...new Set([...decision.evidence, input.reference])];
      } else decision.revokedAt = now;
      return;
    }
    if (decisionsFor(settings)[input.purpose]?.kind === 'human') throw new Error('Human decisions are reserved');
    authorize(config, actor, decisionPermission(settings, input.purpose));
    const assigned = state.decisionAssignments.find(a => a.id === input.assignmentId);
    if (!decisionsFor(settings)[input.purpose]?.roles.includes(actor.role) || !assigned?.active || assigned.role !== actor.role || assigned.sessionId !== actor.sessionId
      || assigned.workCycle !== input.workCycle || state.assignment?.workCycle !== input.workCycle || !state.assignment.active
      || state.assignment.sessionId === actor.sessionId || input.scope.some(s => !assigned.scope.includes(s))) throw new Error('Current independent decision assignment/cycle/scope required');
    const head = observations?.candidate?.pull ?? z.object({ head: z.object({ sha }), base: z.object({ sha }).optional() }).parse(github(`repos/${settings.repository}/pulls/${input.pr}`));
    if (head.head.sha !== input.sha) throw new Error('Decision SHA differs from actual PR head');
    requireEarlierDecisions(settings, state, input.purpose, input.sha, head.base?.sha);
    state.decisions.push({ id: input.requestId, assignmentId: assigned.id, purpose: input.purpose, role: actor.role, sessionId: actor.sessionId,
      pr: input.pr, sha: input.sha, requirementsHash: state.requirements.hash, workCycle: input.workCycle, scope: input.scope, verdict: input.verdict, evidence: input.evidence, reason: input.reason, at: now, revokedAt: null });
  };
}

function requireDecisionAssignment(settings: ReadinessConfig, state: BodyState, purpose: string) {
  if (!earlierDecisionScopes(settings, purpose).length) return;
  const publication = state.requests.find(r => r.id === state.progress?.operationId)?.publication;
  if (!publication) throw new VerbRefusal('Current task-result required before later decision assignment');
  const pull = z.object({ head: z.object({ sha }), base: z.object({ sha }).optional() }).parse(github(`repos/${settings.repository}/pulls/${publication.pr}`));
  requireEarlierDecisions(settings, state, purpose, pull.head.sha, pull.base?.sha);
}

function mutate(config: FactoryConfig, actor: Actor, input: Update | Decision, operation: (state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date, observations?: PublicationObservations, complete = true) {
  const project = Object.hasOwn(config.projects, input.projectId) ? config.projects[input.projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no GitHub BODY contract');
  const settings = readinessForIssue({ ...project.githubReadiness, root: project.root, policy: project.policy }, input.issue);
  if (input.action === 'record') decisionNotes.validateNotesLength(input.reason, project.policy.decisionNotesCharacters);
  if (!observations?.writerVerified) verifyBodyWriter(settings);
  if (observations) observations.writerVerified = true;
  const endpoint = `repos/${settings.repository}/issues/${input.issue}`;
  const before = observations?.issue ?? issueResponse.parse(github(endpoint));
  if (before.number !== input.issue) throw new Error('GitHub returned another issue');
  const current = readBodyState(before.body, before.html_url);
  supersedePublications(settings, current, observations?.candidate ? number => number === observations.candidate!.pull.number ? observations.candidate!.pull : observePull(settings, number) : undefined, before.body);
  refusePendingPublication(current, input.requestId, actor);
  const hash = digest({ actor, input });
  const previous = current?.requests.find(r => r.id === input.requestId);
  if (previous) {
    if (previous.publication?.status === 'superseded') {
      retirePublications(settings, input.issue);
      throw new VerbRefusal(`Publication superseded; re-check current requirements and run make task-reconcile PROJECT=${input.projectId} ROLE=<owner-role> SESSION=<assigned-thread> ISSUE=${input.issue}`);
    }
    if (previous.digest !== hash) throw new Error('Request ID already has a different actor or payload');
    if (input.action === 'assign-decision') requireDecisionAssignment(settings, current!, input.purpose);
    const tool = ['record', 'revoke', 'link-comment'].includes(input.action) ? 'github.decision' : 'github.update';
    const upgrade = previous.operation === undefined;
    if (upgrade) {
      previous.operation = JSON.stringify(input); previous.tool = tool; current!.version++;
      writeIssue(endpoint, before, current!, settings, observations);
    }
    return finishMutation(settings, endpoint, input.requestId, upgrade, observations, complete);
  }
  if ((current?.version ?? 0) !== input.expectedVersion) throw new Error('Stale BODY version; reconcile before explicit retry');
  const now = clock().toISOString();
  if (!current && input.action !== 'reconcile' && input.action !== 'assign' && input.action !== 'release') throw new Error('Reconcile/migrate BODY before ordinary updates');
  if (current && input.action !== 'reconcile' && input.action !== 'assign' && input.action !== 'release' && current.requirements.hash !== requirements(before.body).hash) throw new Error('Current MAIN requirements changed; reconcile first');
  const state = current ? structuredClone(current) : initialState(settings, actor, input.issue, before.body, before.html_url, now, input.action === 'assign' && actor.role === config.topology.coordinator, input.action === 'release' && actor.role === config.topology.coordinator);
  operation(state, settings, now);
  if (input.action === 'assign') refreshRequirements(state, before.body);
  state.version = (current?.version ?? 0) + 1; state.updatedAt = now;
  let publication: BodyState['requests'][number]['publication'] = null;
  if (input.action === 'record' || input.action === 'progress') publication = { pr: input.pr, sha: input.action === 'record' ? input.sha : input.progress.sha, workCycle: input.workCycle, status: 'pending', error: null };
  if (input.action === 'link-comment') {
    const decision = state.decisions.find(d => d.id === input.decisionId)!;
    publication = { pr: decision.pr, sha: decision.sha, workCycle: decision.workCycle, status: 'pending', error: null };
  }
  if (input.action === 'revoke' || input.action === 'rework') {
    const pr = input.action === 'revoke' ? state.decisions.find(d => d.id === input.decisionId)!.pr : input.pr;
    const head = z.object({ head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${pr}`));
    publication = { pr, sha: head.head.sha, workCycle: state.assignment!.workCycle, status: 'pending', error: null };
  }
  const verb = input.action === 'record' ? input.purpose === 'review' ? 'review' : 'decide' : ({ progress: 'task-result', start: 'task-start', assign: 'task-assign', 'assign-decision': 'task-assign', release: 'task-release' } as Record<string, string>)[input.action] ?? 'task-update';
  const owner = [state.assignment, ...state.decisionAssignments].find(assigned => assigned?.role === actor.role && assigned.sessionId === actor.sessionId);
  const command = commandReceipt(actor, { verb, issue: input.issue, pr: publication?.pr ?? null, head: publication?.sha ?? null,
    alias: owner ? assignmentAlias(input.issue, owner) : agentAlias(actor.role, input.issue, state.assignment!.workCycle),
    recovery: `Repeat the original ${verb} command with requestId=${input.requestId}` }, input, now).command;
  state.requests.push({ id: input.requestId, digest: hash, publication, command, operation: JSON.stringify(input), tool: ['record', 'revoke', 'link-comment'].includes(input.action) ? 'github.decision' : 'github.update' });
  let readback: IssueResponse;
  try { readback = writeIssue(endpoint, before, state, settings, observations); } catch (error) {
    rethrowGithubRateLimit(error);
    const failure = publicationError(error);
    failure.message = `Canonical write failed or uncertain: ${failure.message}; inspect and retry the same requestId=${input.requestId}`;
    throw failure;
  }
  return finishMutation(settings, endpoint, input.requestId, true, observations, complete, readback);
}

export function updateGithubTask(config: FactoryConfig, actor: Actor, raw: unknown, clock?: () => Date, observations?: PublicationObservations): unknown {
  return runMutation(config, actor, raw, 'github.update', githubUpdateInput, (input, state, settings, now) => {
    if (input.action === 'release') {
      if (actor.role !== config.topology.coordinator) throw new Error('Only coordinator may release ownership');
      const decisionAssignment = state.decisionAssignments.find(a => a.id === input.assignmentId);
      if (decisionAssignment) {
        if (!decisionAssignment.active || decisionAssignment.workCycle !== input.workCycle || state.assignment?.workCycle !== input.workCycle) throw new Error('Current decision assignment ID/cycle required; no foreign, stale or duplicate release');
        decisionAssignment.active = false;
        return;
      }
      const assignment = state.assignment;
      if (!assignment?.active || assignment.id !== input.assignmentId || assignment.workCycle !== input.workCycle) throw new Error('Current primary assignment ID/cycle required; no foreign, stale or duplicate release');
      state.assignmentHistory ??= [];
      state.assignmentHistory.push({ assignment: structuredClone(assignment), binding: state.binding, progress: state.progress, execution: state.execution,
        disposition: input.disposition, reason: input.reason, reference: input.reference, at: now });
      assignment.active = false;
      state.progress = null;
      state.execution = null;
      state.decisionAssignments.forEach(a => { a.active = false; });
      state.binding = null;
    } else if (input.action === 'assign') {
      if (actor.role !== config.topology.coordinator || state.assignment?.active) throw new Error('Only coordinator may assign an unassigned issue; no duplicate ownership');
      authorize(config, { role: input.targetRole, sessionId: input.targetSession }, 'work.submit');
      if (input.scope.some(id => !settings.outcomes.some(row => row.id === id))) throw new Error('Assignment outside configured scoped criteria');
      if (state.assignment?.id === input.targetId || state.assignmentHistory?.some(entry => entry.assignment.id === input.targetId)) throw new Error('Primary assignment ID already used');
      state.assignment = { id: input.targetId, owner: input.targetOwner, role: input.targetRole, sessionId: input.targetSession, workCycle: (state.assignment?.workCycle ?? 0) + 1, scope: input.scope, reference: state.issue, at: now, active: true };
      state.binding = { threadId: input.targetSession, link: input.targetReference, reference: input.targetReference };
      state.progress = null;
      state.execution = null;
      state.decisionAssignments.forEach(assignment => { assignment.active = false; });
    } else if (input.action === 'assign-decision' || input.action === 'rework') {
      if (actor.role !== config.topology.coordinator) throw new Error('Only configured coordinator can assign or rework');
      if (!state.assignment?.active) throw new Error('Active primary assignment required');
      if (input.action === 'rework') {
        if (input.workCycle !== state.assignment.workCycle) throw new Error('Stale work cycle');
        if (state.execution) {
          state.executionHistory ??= [];
          state.executionHistory.push(state.execution);
        }
        state.assignment.workCycle++;
        state.decisionAssignments.forEach(a => { a.active = false; });
        state.progress = null;
        state.execution = null;
      } else {
        const roles = decisionsFor(settings)[input.purpose]?.roles;
        if (!roles?.includes(input.targetRole) || input.targetSession === state.assignment.sessionId) throw new Error('Unknown or non-independent decision role/session');
        authorize(config, { role: input.targetRole, sessionId: input.targetSession }, decisionPermission(settings, input.purpose));
        if (state.decisionAssignments.some(a => a.id === input.targetId || (a.active && a.scope.some(s => input.scope.includes(s)) && a.role === input.targetRole))) throw new Error('Decision scope already assigned; no duplicate assignment');
        requireDecisionAssignment(settings, state, input.purpose);
        state.decisionAssignments.push({ id: input.targetId, owner: input.targetOwner, role: input.targetRole, sessionId: input.targetSession,
          workCycle: state.assignment.workCycle, scope: input.scope, reference: input.targetReference, at: now, active: true });
      }
    } else {
      if (actor.role === config.topology.coordinator) throw new Error('Coordinator cannot author specialist progress/reconciliation');
      owned(state, actor);
      if (input.action === 'checkpoint' || input.action === 'start') {
        const assignment = owned(state, actor);
        if (assignment.id !== input.assignmentId || assignment.workCycle !== input.workCycle) throw new Error('Current primary assignment ID/cycle required');
        const previous = state.execution;
        if (input.action === 'start' && previous) throw new Error('Execution already recorded; cannot backdate start');
        state.execution = { ...previous, ...input.facts, assignmentId: assignment.id, workCycle: assignment.workCycle,
          startedAt: input.action === 'start' ? now : previous?.startedAt ?? null,
          progressedAt: input.action === 'checkpoint' && input.progress !== null && input.progress !== previous?.progress ? now : previous?.progressedAt ?? null,
          progress: input.action === 'checkpoint' ? input.progress ?? previous?.progress ?? null : null };
      } else if (input.action === 'progress') {
        const assignment = owned(state, actor);
        if (assignment.workCycle !== input.workCycle) throw new Error('Stale work cycle');
        const head = z.object({ head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${input.pr}`));
        if (head.head.sha !== input.progress.sha) throw new Error('Result SHA differs from actual PR head');
        if (input.progress.outcomes?.some(result => !assignment.scope.includes(result.id) || !settings.outcomes.some(row => row.id === result.id && row.source === 'result'))) throw new Error('Result outside owned configured criterion scope');
        const previous = state.progress;
        const substantive = (value: typeof input.progress) => digest({ sha: value.sha, evidence: value.evidence, outcomes: value.outcomes, slices: value.slices });
        if (!previous || substantive(previous) !== substantive(input.progress)) {
          state.execution ??= { assignmentId: assignment.id, workCycle: assignment.workCycle, input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null, startedAt: null, progressedAt: null, progress: null };
          state.execution.progressedAt = now;
        }
        state.progress = { ...previous, ...input.progress,
          outcomes: input.progress.outcomes?.map(outcome => ({ ...previous?.outcomes?.find(old => old.id === outcome.id), ...outcome })),
          slices: input.progress.slices.map(slice => ({ ...previous?.slices.find(old => old.issue === slice.issue), ...slice })), at: now, role: actor.role, sessionId: actor.sessionId, assignmentId: assignment.id, workCycle: assignment.workCycle, operationId: input.requestId, requirementsHash: state.requirements.hash };
      } else {
        const current = observeTask(settings, input.issue).issue;
        refreshRequirements(state, current.body ?? '');
      }
    }
  }, clock, observations);
}
