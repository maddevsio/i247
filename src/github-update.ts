import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { authorize, type Actor } from './authorization.js';
import { bodyStateSchema, progressSchema, checkpointFactsSchema, currentDecision, pendingPublications, readBodyState, replaceBodyState, type BodyState } from './github-body.js';
import { prCheck } from './pr-status.js';
import { managedSection } from './markdown-source.js';
import { github, verifyBodyWriter, readinessForIssue, type ReadinessConfig } from './pr-observation.js';
import { issueRequirements, observeTask } from './task-observation.js';

const text = z.string().trim().min(1).max(4096);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const base = { projectId: text, issue: z.number().int().positive(), expectedVersion: z.number().int().nonnegative(), requestId: text };
const retryInput = z.strictObject({ projectId: text, issue: z.number().int().positive(), requestId: text, action: z.literal('retry') });
const scope = z.array(text).min(1).max(30).refine(v => new Set(v).size === v.length, 'Duplicate scope');
const supersedeInput = z.strictObject({ ...base, action: z.literal('supersede-publication'), receiptId: text, pr: z.number().int().positive(), originalSha: sha, workCycle: z.number().int().positive(), observedHead: sha, reason: text, reference: z.url() });
export const githubUpdateInput = z.discriminatedUnion('action', [retryInput,
  z.strictObject({ ...base, action: z.literal('reconcile') }),
  supersedeInput,
  z.strictObject({ ...base, action: z.literal('release'), assignmentId: text, workCycle: z.number().int().positive(), disposition: z.enum(['stopped', 'completed']), reason: text, reference: z.url() }),
  z.strictObject({ ...base, action: z.literal('assign'), targetId: text, targetOwner: text, targetRole: text, targetSession: text, targetReference: z.url().startsWith('t3-thread://'), scope }),
  z.strictObject({ ...base, action: z.literal('progress'), pr: z.number().int().positive(), workCycle: z.number().int().positive(), progress: progressSchema.omit({ at: true, role: true, sessionId: true, assignmentId: true, operationId: true, workCycle: true, requirementsHash: true }) }),
  z.strictObject({ ...base, action: z.literal('start'), assignmentId: text, workCycle: z.number().int().positive(), facts: checkpointFactsSchema }),
  z.strictObject({ ...base, action: z.literal('checkpoint'), assignmentId: text, workCycle: z.number().int().positive(), facts: checkpointFactsSchema, progress: text.nullable() }),
  z.strictObject({ ...base, action: z.literal('assign-decision'), purpose: z.enum(['review', 'acceptance']), targetId: text,
    targetOwner: text, targetRole: text, targetSession: text, targetReference: z.url().startsWith('t3-thread://'), scope }),
  z.strictObject({ ...base, action: z.literal('rework'), pr: z.number().int().positive(), workCycle: z.number().int().positive() }),
]);
export const githubDecisionInput = z.discriminatedUnion('action', [retryInput,
  z.strictObject({ ...base, action: z.literal('record'), assignmentId: text, purpose: z.enum(['review', 'acceptance']), pr: z.number().int().positive(),
    sha, workCycle: z.number().int().positive(), scope, verdict: z.enum(['passed', 'failed', 'blocked']), evidence: z.array(z.url()).min(1).max(20), reason: text }),
  z.strictObject({ ...base, action: z.literal('revoke'), decisionId: text }),
]);
type Update = Exclude<z.infer<typeof githubUpdateInput>, { action: 'retry' }>;
type Decision = Exclude<z.infer<typeof githubDecisionInput>, { action: 'retry' }>;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requirements = (body: string) => { const snapshot = issueRequirements(body); return { algorithm: 'sha256' as const, hash: createHash('sha256').update(snapshot).digest('hex'), snapshot }; };

function refreshRequirements(state: BodyState, body: string) {
  const next = requirements(body);
  if (state.requirements.hash !== next.hash) state.requirementsHistory.push({ requirements: state.requirements, reference: state.issue, at: state.updatedAt });
  state.requirements = next;
}

function owned(state: BodyState, actor: Actor) {
  if (!state.assignment?.active || state.assignment.role !== actor.role || state.assignment.sessionId !== actor.sessionId) throw new Error('Active GitHub assignment ownership required');
  return state.assignment;
}
function parentScope(config: ReadinessConfig, actor: Actor, issue: number): void {
  if (!config.pilot?.children.includes(issue)) throw new Error('Unassigned issue is outside existing parent scope');
  const parent = observeTask(config, config.pilot.rootIssue).metadata;
  if (!parent) throw new Error('Canonical parent BODY required before child reconciliation');
  owned(parent, actor);
}

function initialState(config: ReadinessConfig, parent: ReadinessConfig, actor: Actor, issue: number, body: string, url: string, now: string, allowAssign: boolean, allowRelease: boolean): BodyState {
  const observed = observeTask(config, issue);
  const assignments = observed.records.filter(r => r.record.kind === 'assignment');
  if (assignments.length > 1) throw new Error('Legacy ownership is ambiguous; no migration');
  const entry = assignments[0];
  const assignment = entry?.record;
  const related = observed.records.filter(r => 'assignmentRequestId' in r.record && r.record.assignmentRequestId === assignment?.requestId && r.record.owner === assignment?.owner && r.record.workCycle === assignment?.workCycle);
  const binding = related.findLast(r => r.record.kind === 'binding-receipt');
  if (assignment?.kind === 'assignment') {
    if (assignment.issue !== url || binding?.record.kind !== 'binding-receipt' || (!allowRelease && (assignment.role !== actor.role || binding.record.threadId !== actor.sessionId))) throw new Error('Legacy migration requires the actual existing owner role/session binding');
  } else if (!allowAssign) parentScope(parent, actor, issue);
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

function issueBody(before: IssueResponse, state: BodyState, settings: ReadinessConfig): string {
  const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');
  const pending = pendingPublications(state);
  const currentRequirements = requirements(before.body).hash === state.requirements.hash;
  const start = '<!-- project-24-7:execution:start -->';
  const end = '<!-- project-24-7:execution:end -->';
  const lines = [start, '| Field | Current slice status |', '| --- | --- |',
    '| Readiness | ❔ unknown — no automatic ready/merge grant; parent pilot is separate |',
    `| Owner | ${cell(state.assignment?.active ? state.assignment.owner : 'Unassigned')} |`,
    `| Wait | ${cell(currentRequirements ? state.progress?.reason ?? 'Current owner result/decision pending' : 'Requirements changed; explicit reconciliation required')} |`,
    `| Next | ${cell(pending.length ? `Retry the same operation: ${pending.map(r => r.id).join(', ')}` : currentRequirements ? state.progress?.next ?? 'Assigned owner supplies current scoped evidence' : 'Existing owner reconciles current MAIN requirements')} |`,
    `| Publication | ${pending.length ? '⏳ pending — recorded result retained; same request retry required' : 'No pending publication operation'} |`,
    `| Source | ${state.progress?.at ?? state.updatedAt}; historical GitHub report, not live T3 alarm state |`];
  if (state.decisions.length) {
    lines.push('', '| Scope / role | Decision | SHA / cycle |', '| --- | --- | --- |');
    for (const decision of state.decisions) {
      const effective = currentRequirements ? currentDecision(state, decision.purpose, decision.scope[0], decision.sha, settings.decisionRoles?.[decision.purpose]) : null;
      const status = effective?.id === decision.id ? decision.verdict === 'passed' ? '✅ passed' : decision.verdict === 'failed' ? '❌ failed' : '⛔ blocked' : '❔ unknown — stale, revoked or publication pending';
      lines.push(`| ${cell(decision.scope.join(', '))} / ${cell(decision.role)} | ${status}: ${cell(decision.reason)} | ${decision.sha} / ${decision.workCycle} |`);
    }
  }
  lines.push(end);
  const body = replaceBodyState(before.body, state);
  const section = managedSection(body, start, end);
  return section ? body.slice(0, section.start) + lines.join('\n') + body.slice(section.end) : lines.join('\n') + '\n\n' + body;
}

function writeIssue(endpoint: string, before: IssueResponse, state: BodyState, settings: ReadinessConfig, guard?: () => void) {
  const body = issueBody(before, bodyStateSchema.parse(state), settings);
  const preflight = issueResponse.parse(github(endpoint));
  if (JSON.stringify(preflight) !== JSON.stringify(before)) throw new Error('Issue changed before write; reconcile and explicitly retry');
  guard?.();
  github(endpoint, { body });
  const readback = issueResponse.parse(github(endpoint));
  if (readback.body !== body) throw new Error('BODY readback mismatch; outcome uncertain, inspect before explicit retry');
  return readback;
}

function finishPublication(settings: ReadinessConfig, endpoint: string, requestId: string, changed: boolean) {
  let observed = issueResponse.parse(github(endpoint));
  let state = readBodyState(observed.body, observed.html_url)!;
  const receipt = state.requests.find(r => r.id === requestId)!;
  if (!receipt.publication) return { changed, status: 'recorded', version: state.version, url: observed.html_url };
  if (receipt.publication.status === 'superseded') throw new Error('Publication superseded; original request is historical and cannot retry');
  try {
    if (state.requirements.hash !== requirements(observed.body).hash || state.assignment?.workCycle !== receipt.publication.workCycle) throw new Error('Publication requirements/cycle are stale');
    const published = prCheck(settings, receipt.publication.pr, receipt.publication.sha);
    if (!published.published || published.head !== receipt.publication.sha) throw new Error('Authorized candidate publication did not complete');
    observed = issueResponse.parse(github(endpoint));
    state = readBodyState(observed.body, observed.html_url)!;
    const refreshed = state.requests.find(r => r.id === requestId)!;
    if (refreshed.publication!.status === 'superseded') throw new Error('Publication superseded');
    if (state.requirements.hash !== requirements(observed.body).hash || state.assignment?.workCycle !== refreshed.publication!.workCycle) throw new Error('Publication requirements/cycle changed');
    if (refreshed.publication!.status === 'published' && !published.changed) return { changed, status: 'published', version: state.version, url: observed.html_url, head: published.head, retryRef: requestId, ready: published.ready, complete: published.ready, blockers: published.blockers };
    refreshed.publication!.status = 'published'; refreshed.publication!.error = null;
    state.version++; state.updatedAt = new Date().toISOString();
    writeIssue(endpoint, observed, state, settings);
    const confirmed = prCheck(settings, refreshed.publication!.pr, refreshed.publication!.sha);
    if (!confirmed.published || confirmed.head !== refreshed.publication!.sha) throw new Error('Confirmed candidate changed');
    return { changed: changed || published.changed || confirmed.changed, status: 'published', version: state.version, url: observed.html_url, head: published.head, retryRef: requestId, ready: false, complete: false, blockers: [...published.blockers, ...confirmed.blockers] };
  } catch {
    let superseded = false;
    try {
      const latest = issueResponse.parse(github(endpoint));
      const retained = readBodyState(latest.body, latest.html_url)!;
      const pending = retained.requests.find(r => r.id === requestId)!.publication!;
      superseded = pending.status === 'superseded';
      if (superseded) throw new Error('Publication superseded');
      pending.status = 'pending'; pending.error = 'Publication failed or uncertain; inspect current candidate and retry the same command/request';
      retained.version++; retained.updatedAt = new Date().toISOString();
      writeIssue(endpoint, latest, retained, settings);
    } catch { /* The previously recorded pending receipt remains the recovery source if API is unavailable. */ }
    if (superseded) throw new Error('Publication superseded; original request is historical and cannot retry');
    throw new Error(`Publication pending; canonical result preserved. Retry the same command with requestId=${requestId}; no new decision or cycle.`);
  }
}

function retryGithub(config: FactoryConfig, actor: Actor, input: z.infer<typeof retryInput>, tool: 'github.update' | 'github.decision', clock: () => Date): unknown {
  const settings = config.projects[input.projectId]?.githubReadiness;
  if (!settings) throw new Error('Project has no GitHub BODY contract');
  const issue = issueResponse.parse(github(`repos/${settings.repository}/issues/${input.issue}`));
  const state = readBodyState(issue.body, issue.html_url);
  const receipt = state?.requests.find(r => r.id === input.requestId);
  if (!receipt?.operation || receipt.tool !== tool) throw new Error('Unknown/legacy retry receipt; provide the original request without inventing a new ID');
  const original = JSON.parse(receipt.operation);
  if (original.action === 'retry') throw new Error('Invalid recursive retry receipt');
  return tool === 'github.update' ? updateGithubTask(config, actor, original, clock) : recordGithubDecision(config, actor, original);
}

function runMutation<T extends Update | Decision>(config: FactoryConfig, actor: Actor, raw: unknown,
  tool: 'github.update' | 'github.decision', schema: z.ZodType<T | z.infer<typeof retryInput>>,
  operation: (input: T, state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date = () => new Date()): unknown {
  authorize(config, actor, tool);
  const input = schema.parse(raw);
  if (input.action === 'retry') return retryGithub(config, actor, input, tool, clock);
  return mutate(config, actor, input, tool, (state, settings, now) => operation(input as T, state, settings, now), clock);
}

export function recordGithubDecision(config: FactoryConfig, actor: Actor, raw: unknown): unknown {
  return runMutation(config, actor, raw, 'github.decision', githubDecisionInput, decisionOperation(config, actor));
}

function decisionOperation(config: FactoryConfig, actor: Actor) {
  return (input: Decision, state: BodyState, settings: ReadinessConfig, now: string) => {
    if (input.action === 'revoke') {
      const decision = state.decisions.find(d => d.id === input.decisionId);
      if (!decision || decision.role !== actor.role || decision.sessionId !== actor.sessionId) throw new Error('Own decision required for revocation');
      authorize(config, actor, `${decision.purpose}.record`);
      decision.revokedAt = now;
      return;
    }
    authorize(config, actor, `${input.purpose}.record`);
    const assigned = state.decisionAssignments.find(a => a.id === input.assignmentId);
    if (!settings.decisionRoles?.[input.purpose].includes(actor.role) || !assigned?.active || assigned.role !== actor.role || assigned.sessionId !== actor.sessionId
      || assigned.workCycle !== input.workCycle || state.assignment?.workCycle !== input.workCycle || !state.assignment.active
      || state.assignment.sessionId === actor.sessionId || input.scope.some(s => !assigned.scope.includes(s))) throw new Error('Current independent decision assignment/cycle/scope required');
    const head = z.object({ head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${input.pr}`));
    if (head.head.sha !== input.sha) throw new Error('Decision SHA differs from actual PR head');
    state.decisions.push({ id: input.requestId, assignmentId: assigned.id, purpose: input.purpose, role: actor.role, sessionId: actor.sessionId,
      pr: input.pr, sha: input.sha, requirementsHash: state.requirements.hash, workCycle: input.workCycle, scope: input.scope, verdict: input.verdict, evidence: input.evidence, reason: input.reason, at: now, revokedAt: null });
  };
}

function mutate(config: FactoryConfig, actor: Actor, input: Update | Decision, tool: 'github.update' | 'github.decision', operation: (state: BodyState, settings: ReadinessConfig, now: string) => void, clock: () => Date) {
  const project = Object.hasOwn(config.projects, input.projectId) ? config.projects[input.projectId] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no GitHub BODY contract');
  const settings = readinessForIssue(project.githubReadiness, input.issue);
  verifyBodyWriter(settings);
  const endpoint = `repos/${settings.repository}/issues/${input.issue}`;
  const before = issueResponse.parse(github(endpoint));
  if (before.number !== input.issue) throw new Error('GitHub returned another issue');
  const current = readBodyState(before.body, before.html_url);
  const hash = digest({ actor, input });
  const previous = current?.requests.find(r => r.id === input.requestId);
  if (previous) {
    if (previous.digest !== hash || (previous.tool !== undefined && previous.tool !== tool)) throw new Error('Request ID already has a different actor or payload or tool');
    const upgrade = previous.operation === undefined;
    if (upgrade) {
      previous.operation = JSON.stringify(input); previous.tool = tool; current!.version++;
      writeIssue(endpoint, before, current!, settings);
    }
    return finishPublication(settings, endpoint, input.requestId, upgrade);
  }
  if ((current?.version ?? 0) !== input.expectedVersion) throw new Error('Stale BODY version; reconcile before explicit retry');
  const now = clock().toISOString();
  if (!current && input.action !== 'reconcile' && input.action !== 'assign' && input.action !== 'release') throw new Error('Reconcile/migrate BODY before ordinary updates');
  if (current && input.action !== 'reconcile' && input.action !== 'assign' && input.action !== 'release' && current.requirements.hash !== requirements(before.body).hash) throw new Error('Current MAIN requirements changed; reconcile first');
  const state = current ? structuredClone(current) : initialState(settings, project.githubReadiness, actor, input.issue, before.body, before.html_url, now, input.action === 'assign' && actor.role === config.topology.coordinator, input.action === 'release' && actor.role === config.topology.coordinator);
  operation(state, settings, now);
  if (input.action === 'assign') refreshRequirements(state, before.body);
  state.version = (current?.version ?? 0) + 1; state.updatedAt = now;
  let publication: BodyState['requests'][number]['publication'] = null;
  if (input.action === 'record' || input.action === 'progress') publication = { pr: input.pr, sha: input.action === 'record' ? input.sha : input.progress.sha, workCycle: input.workCycle, status: 'pending', error: null };
  if (input.action === 'revoke' || input.action === 'rework') {
    const pr = input.action === 'revoke' ? state.decisions.find(d => d.id === input.decisionId)!.pr : input.pr;
    const head = z.object({ head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${pr}`));
    publication = { pr, sha: head.head.sha, workCycle: state.assignment!.workCycle, status: 'pending', error: null };
  }
  state.requests.push({ id: input.requestId, digest: hash, publication, operation: JSON.stringify(input), tool });
  const guard = input.action === 'supersede-publication' ? () => {
    observeSupersedingHead(settings, input);
  } : undefined;
  try { writeIssue(endpoint, before, state, settings, guard); } catch { throw new Error(`Canonical write failed or uncertain; inspect and retry the same requestId=${input.requestId}`); }
  return finishPublication(settings, endpoint, input.requestId, true);
}

function observeSupersedingHead(settings: ReadinessConfig, input: z.infer<typeof supersedeInput>) {
  const pull = z.object({ number: z.number().int().positive(), head: z.object({ sha }) }).parse(github(`repos/${settings.repository}/pulls/${input.pr}`));
  if (pull.number !== input.pr || pull.head.sha !== input.observedHead || pull.head.sha === input.originalSha) throw new Error('Observed PR head must match and supersede original head');
}

function supersede(input: z.infer<typeof supersedeInput>, state: BodyState, settings: ReadinessConfig, now: string, actor: Actor) {
  owned(state, actor);
  const receipt = state.requests.find(r => r.id === input.receiptId);
  const publication = receipt?.publication;
  if (!receipt?.operation || !publication || publication.status !== 'pending' || publication.pr !== input.pr || publication.sha !== input.originalSha || publication.workCycle !== input.workCycle) throw new Error('Matching pending publication receipt required');
  observeSupersedingHead(settings, input);
  publication.status = 'superseded';
  publication.disposition = { actorRole: actor.role, actorSession: actor.sessionId, reason: input.reason, originalHead: input.originalSha, observedHead: input.observedHead, at: now, reference: input.reference };
}

export function updateGithubTask(config: FactoryConfig, actor: Actor, raw: unknown, clock?: () => Date): unknown {
  return runMutation(config, actor, raw, 'github.update', githubUpdateInput, (input, state, settings, now) => {
    if (input.action === 'supersede-publication') {
      supersede(input, state, settings, now, actor);
    } else if (input.action === 'release') {
      if (actor.role !== config.topology.coordinator) throw new Error('Only coordinator may release primary ownership');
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
        const roles = settings.decisionRoles?.[input.purpose];
        if (!roles?.includes(input.targetRole) || input.targetSession === state.assignment.sessionId) throw new Error('Unknown or non-independent decision role/session');
        authorize(config, { role: input.targetRole, sessionId: input.targetSession }, `${input.purpose}.record`);
        if (state.decisionAssignments.some(a => a.id === input.targetId || (a.active && a.scope.some(s => input.scope.includes(s)) && a.role === input.targetRole))) throw new Error('Decision scope already assigned; no duplicate assignment');
        state.decisionAssignments.push({ id: input.targetId, owner: input.targetOwner, role: input.targetRole, sessionId: input.targetSession,
          workCycle: state.assignment.workCycle, scope: input.scope, reference: input.targetReference, at: now, active: true });
      }
    } else {
      if (actor.role === config.topology.coordinator) throw new Error('Coordinator cannot author specialist progress/reconciliation');
      if (state.assignment) owned(state, actor); else parentScope(config.projects[input.projectId].githubReadiness!, actor, input.issue);
      if (input.action === 'checkpoint' || input.action === 'start') {
        const assignment = owned(state, actor);
        if (assignment.id !== input.assignmentId || assignment.workCycle !== input.workCycle) throw new Error('Current primary assignment ID/cycle required');
        const previous = state.execution;
        if (input.action === 'start' && previous) throw new Error('Execution already recorded; cannot backdate start');
        state.execution = { ...input.facts, assignmentId: assignment.id, workCycle: assignment.workCycle,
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
        state.progress = { ...input.progress, at: now, role: actor.role, sessionId: actor.sessionId, assignmentId: assignment.id, workCycle: assignment.workCycle, operationId: input.requestId, requirementsHash: state.requirements.hash };
      } else {
        const current = observeTask(settings, input.issue).issue;
        refreshRequirements(state, current.body ?? '');
      }
    }
  }, clock);
}
