import { taskMetadataText as text } from '../model/task-metadata-text.js';
import { sha256DigestSchema } from '../model/sha256-digest.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { acEvidence } from '../pr/pr-body-input.js';
import { refreshRequirements, upgradeRequirements, snapshotHash } from './github-requirements.js';
import { repositoryAlias } from '../github/repository-alias.js';
import type { Actor } from '../config/authorization.js';
import { refuseUnfinishedCommand } from '../cli/command-receipt.js';
import * as bodyBudget from '../github/body-budget.js';
import * as commandStorage from '../cli/command-storage.js';
import { boundHistory, historyLimits, type HistoryProtection } from './github-history.js';
import { AdmissionBusy, VerbRefusal } from '../model/verb-refusal.js';
import { decisionNotesSchema } from '../config/decision-notes.js';
import { z } from 'zod';
import { snapshotPointer, type issueSnapshotReader } from './github-requirements-snapshot.js';
import { managedSection } from '../cli/markdown-source.js';

export const metadataStart = '<!-- project-24-7:metadata:start -->';
export const metadataEnd = '<!-- project-24-7:metadata:end -->';
const publicationLimits = {
  outcomeLimit: 30,
  progressSliceLimit: 5,
  assignmentScopeLimit: 30,
  resourceLimit: 30,
};

const metadataIndent = 2;
const diagnosticFieldCount = 3;

const sha = commitShaSchema;
const reference = z.url();
const evidenceLinks = z.array(reference).max(historyLimits.evidenceLimit);
const assignmentScope = z.array(text).min(1).max(publicationLimits.assignmentScopeLimit);
const checkpointResources = z.array(text).max(publicationLimits.resourceLimit);
export const requirementsSchema = z.looseObject({ algorithm: z.literal('sha256'), hash: sha256DigestSchema, snapshot: z.string() })
  .refine(value => snapshotHash(value.snapshot) === value.hash, 'Invalid requirements snapshot hash');
export const sliceSchema = z.looseObject({ issue: githubNumberSchema, phase: z.enum(['not-started', 'implementing', 'blocked', 'reported-complete']),
  reason: text, next: text, trigger: text });
const resultSchema = z.looseObject({ id: text, verdict: z.enum(['passed', 'failed', 'pending', 'blocked', 'unknown']), summary: text,
  evidence: evidenceLinks }).refine(result => result.verdict !== 'passed' || result.evidence.length > 0, 'Passed result requires evidence');
export const progressSchema = z.strictObject({ notes: z.string().optional(), acEvidence: acEvidence.optional(), sha, reason: text, next: text, trigger: text, evidence: evidenceLinks,
  requirementsHash: sha256DigestSchema.optional(), role: text.optional(), sessionId: text.optional(), assignmentId: text.optional(), operationId: text.optional(), workCycle: z.int().positive().optional(), outcomes: z.array(resultSchema).max(publicationLimits.outcomeLimit).optional(),
  slices: z.array(sliceSchema).max(publicationLimits.progressSliceLimit).refine(values => new Set(values.map(v => v.issue)).size === values.length, 'Duplicate progress slice'), at: z.iso.datetime() });
const assignmentSchema = z.looseObject({ id: text, owner: text, role: text, sessionId: text, workCycle: z.int().positive(),
  scope: assignmentScope, reference, at: z.iso.datetime(), active: z.boolean() });
export const checkpointFactsSchema = z.strictObject({ input: text, output: text, resources: checkpointResources,
  checkpointDue: z.iso.datetime().nullable(), wait: text.nullable(), next: text.nullable() });
const executionSchema = checkpointFactsSchema.loose().extend({ input: text.nullable(), output: text.nullable(), resources: checkpointResources.nullable(), assignmentId: text, workCycle: z.int().positive(),
  startedAt: z.iso.datetime().nullable(), progressedAt: z.iso.datetime().nullable(), progress: text.nullable() });
const decisionSchema = z.looseObject({ id: text, pr: githubNumberSchema, assignmentId: text, purpose: z.string().regex(/^[a-z][a-z0-9_-]*$/), role: text, sessionId: text,
  sha, requirementsHash: sha256DigestSchema, workCycle: z.int().positive(), scope: assignmentScope, verdict: z.enum(['passed', 'failed', 'blocked']),
  evidence: evidenceLinks.min(1), reason: decisionNotesSchema, at: z.iso.datetime(), revokedAt: z.iso.datetime().nullable() });
export const triageAction = z.enum(['reprioritize', 'restart', 'split', 'keep']);
const countsSchema = z.strictObject({ ownReturns: z.int().nonnegative(), externalReturns: z.int().nonnegative(), ageHours: z.number().nonnegative() });
export const triageSchema = z.looseObject({ requestId: z.string(), assignmentId: z.string(), at: z.iso.datetime(),
  action: triageAction, reason: z.string(), role: z.string(), sessionId: z.string(), counts: countsSchema });

export const bodyStateSchema = z.looseObject({ schemaVersion: z.int().positive(), version: z.int().positive(), issue: reference, updatedAt: z.iso.datetime(),
  requirements: requirementsSchema, assignment: assignmentSchema.nullable(), decisionAssignments: z.array(assignmentSchema).max(historyLimits.activeDecisionAssignmentLimit),
  assignmentHistory: z.array(z.looseObject({ assignment: assignmentSchema,
    binding: z.looseObject({ threadId: text, link: z.string().startsWith('t3-thread://'), reference }).nullable(),
    progress: progressSchema.loose().nullable(), execution: executionSchema.nullable().optional(), checkoutReleasedAt: z.iso.datetime().optional(), disposition: z.enum(['stopped', 'completed']), reason: text, reference, at: z.iso.datetime() })).max(historyLimits.assignmentHistoryLimit).optional(),
  binding: z.looseObject({ threadId: text, link: z.string().startsWith('t3-thread://'), reference }).nullable(), progress: progressSchema.loose().nullable(),
  execution: executionSchema.nullable().optional(), triage: triageSchema.optional(),
  deliveryVerification: z.looseObject({ pr: githubNumberSchema, head: sha, expectedBase: sha.nullable(), testedMerge: sha.nullable(),
    testedTree: sha.nullable().optional(), actualTree: sha.nullable().optional(), mergeCommit: sha.nullable(), actualParent: sha.nullable(), status: z.enum(['pending', 'matched', 'mismatch', 'unknown']), warning: text.nullable(), at: z.iso.datetime() }).optional(),
  delivery: z.looseObject({ pr: githubNumberSchema, sha, at: z.iso.datetime() }).optional(),
  executionHistory: z.array(executionSchema).max(historyLimits.executionHistoryLimit).optional(),
  decisions: z.array(decisionSchema).max(historyLimits.decisionHistoryLimit), requirementsHistory: z.array(z.looseObject({ requirements: requirementsSchema, reference, at: z.iso.datetime() })).max(historyLimits.requirementsHistoryLimit),
  legacy: z.looseObject({ disposition: z.literal('historical-provenance-only'), references: z.array(reference).max(historyLimits.legacyReferenceLimit) }),
  requests: z.array(z.looseObject({ id: text, digest: sha256DigestSchema, tool: z.enum(['github.update', 'github.decision']).optional(), operation: z.string().max(historyLimits.operationTextLimit).optional(), command: z.looseObject({ verb: text, issue: z.int().nonnegative(), pr: githubNumberSchema.nullable().optional(), head: sha.nullable().optional(), alias: text, role: text, sessionId: text.optional(), assignmentId: text.optional(), startedAt: z.iso.datetime(), finishedAt: z.iso.datetime().nullable(), exit: z.int().nullable(), recovery: text.optional() }).optional(), publication: z.looseObject({ pr: githubNumberSchema, sha, workCycle: z.int().positive(), status: z.enum(['pending', 'published', 'superseded']), error: text.nullable() }).nullable() })).max(historyLimits.requestHistoryLimit),
});
export type BodyState = z.infer<typeof bodyStateSchema>;

const snapshotBodyVersion = 2;
const snapshotStorage = 'issue-comment-v1';
const snapshotBodySchema = bodyStateSchema.extend({
  schemaVersion: z.literal(snapshotBodyVersion),
  requirementsStorage: z.literal(snapshotStorage),
  requirements: snapshotPointer,
  requirementsHistory: bodyStateSchema.shape.requirementsHistory.element.extend({ requirements: snapshotPointer }).array().max(historyLimits.requirementsHistoryLimit),
});
type SnapshotReader = ReturnType<typeof issueSnapshotReader>;

function parseStoredState(value: unknown, issue: string, readSnapshot?: SnapshotReader): BodyState {
  const storage = (value as { requirementsStorage?: unknown } | null)?.requirementsStorage;
  if (storage !== snapshotStorage) return bodyStateSchema.parse(value);
  if (!readSnapshot) throw new VerbRefusal('Snapshot-backed BODY requires a configured reader; no publication');
  const stored = snapshotBodySchema.parse(value);
  if (repositoryAlias(stored.issue) !== repositoryAlias(issue)) throw new Error('Production metadata names a different issue');
  const requirements = readSnapshot(stored.requirements);
  const requirementsHistory = stored.requirementsHistory.map(entry => ({ ...entry, requirements: readSnapshot(entry.requirements) }));
  return { ...stored, requirements, requirementsHistory };
}

/** Old operations remain history; only the active work cycle can require recovery. */
export function pendingPublications(state: BodyState | null) {
  const assignment = state?.assignment;
  return assignment?.active ? state!.requests.filter(request => request.publication?.status === 'pending' && request.publication.workCycle === assignment.workCycle) : [];
}

/** One bounded BODY protocol. Human tables and review-comment JSON are never parsed as evidence. */
export function readBodyState(body: string, issue: string, sections?: string[], readSnapshot?: SnapshotReader): BodyState | null {
  const state = readStoredBodyState(body, issue, readSnapshot);
  if (state?.schemaVersion === 1) upgradeRequirements(state, body, sections);
  return state;
}

/** Read persisted receipts without interpreting the issue's live requirements. */
export function readStoredBodyState(body: string, issue: string, readSnapshot?: SnapshotReader): BodyState | null {
  const located = managedSection(body, metadataStart, metadataEnd);
  if (!located) return null;
  const section = located.content;
  if (Buffer.byteLength(section, 'utf8') > bodyBudget.githubBodyByteLimit) throw new VerbRefusal('Production metadata exceeds 65536-byte cap');
  const match = /```json\n([\s\S]*?)\n```/.exec(section);
  if (!match) throw new Error('Missing production metadata JSON');
  const state = parseStoredState(JSON.parse(match[1]), issue, readSnapshot);
  const creating = repositoryAlias(state.issue) === repositoryAlias(issue).replace(/\/[1-9]\d*$/, '/0') && state.requests.some(r => r.command?.verb === 'task-new' && r.command.issue === 0 && r.command.finishedAt === null);
  if (repositoryAlias(state.issue) !== repositoryAlias(issue) && !creating) throw new Error('Production metadata names a different issue');
  return state;
}

export function replaceBodyState(body: string, state: BodyState, budget = bodyBudget.defaultMetadataBudgetBytes, project?: (body: string) => string, protection?: HistoryProtection): string {
  const original = readBodyState(body, state.issue);
  if (state.schemaVersion > 1 || (original && original.schemaVersion > 1)) throw new VerbRefusal('metadata written by a newer factory; update the runtime');
  commandStorage.compactCommands(state);
  boundHistory(state, undefined, protection?.heads, false, protection?.carried);
  const current = managedSection(body, metadataStart, metadataEnd);
  for (;;) {
    const value = bodyStateSchema.parse(state);
    const section = [metadataStart, '<details><summary>Production metadata v1 (managed)</summary>', '', '```json', JSON.stringify(value, null, metadataIndent), '```', '</details>', metadataEnd].join('\n');
    const replaced = current ? body.slice(0, current.start) + section + body.slice(current.end) : `${section}\n\n${body}`;
    const result = project ? project(replaced) : replaced;
    if (Buffer.byteLength(result, 'utf8') <= budget && Buffer.byteLength(result, 'utf8') <= bodyBudget.githubBodyByteLimit) return result;
    if (!boundHistory(state, undefined, protection?.heads, true, protection?.carried)) {
      return protectedBody(result, section, state, budget);
    }
  }
}

/** Preserve the configured publication headroom after the next requirements reconciliation. */
export function checkTaskBodyHeadroom(
  body: string, state: BodyState, budget = bodyBudget.defaultMetadataBudgetBytes,
  sections?: string[], protection?: HistoryProtection,
) {
  const reconciled = structuredClone(state);
  refreshRequirements(reconciled, body, sections);
  const projected = replaceBodyState(body, reconciled, budget, undefined, protection);
  const bytes = Buffer.byteLength(projected);
  if (bytes > budget) {
    throw new VerbRefusal(`Reconciled task body needs ${bytes} bytes, above the ${budget}-byte publication budget. Shorten the visible requirements and retry.`);
  }
}

function protectedBody(result: string, section: string, state: BodyState, budget: number) {
  const sizes = Object.entries(state).map(([name, field]) => ({ name, bytes: Buffer.byteLength(JSON.stringify(field, null, metadataIndent) ?? '', 'utf8') }));
  sizes.push({ name: 'visibleBody', bytes: Buffer.byteLength(result, 'utf8') - Buffer.byteLength(section, 'utf8') });
  const largest = sizes.sort((a, b) => b.bytes - a.bytes).slice(0, diagnosticFieldCount).map(field => `${field.name}=${field.bytes} bytes`).join(', ');
  if (Buffer.byteLength(result, 'utf8') > bodyBudget.githubBodyByteLimit) throw new VerbRefusal(`Metadata body exceeds 65536-byte cap: largest protected fields ${largest}`);
  bodyBudget.assertBodyBudget(result, budget);
  return result;
}

/** Exact SHA/cycle/scope and active independent assignment are mandatory for a current decision. */
export function currentDecision(state: BodyState | null, purpose: string, scope: string, revision: string, roles: readonly string[] | undefined) {
  if (!state?.assignment?.active || !roles) return null;
  return state.decisions.findLast(decision => {
    const assigned = state.decisionAssignments.find(assignment => assignment.id === decision.assignmentId);
    return state.requests.some(r => r.id === decision.id && r.publication?.status === 'published' && r.publication.error === null && r.publication.sha === decision.sha && r.publication.workCycle === decision.workCycle) && decision.requirementsHash === state.requirements.hash && decision.purpose === purpose && decision.sha === revision && decision.workCycle === state.assignment!.workCycle
      && decision.scope.includes(scope) && decision.revokedAt === null && roles.includes(decision.role)
      && assigned?.active === true && assigned.role === decision.role && assigned.sessionId === decision.sessionId
      && assigned.workCycle === decision.workCycle && assigned.scope.includes(scope)
      && decision.sessionId !== state.assignment!.sessionId;
  }) ?? null;
}

/** Worker results are scoped declarations, distinct from independent reviewer/acceptor decisions. */
export function currentResult(state: BodyState | null, scope: string, revision: string) {
  const assignment = state?.assignment;
  const result = state?.progress;
  if (!assignment?.active || !result || result.requirementsHash !== state!.requirements.hash || result.sha !== revision || !resultOwner(result, assignment, scope)
    || !state!.requests.some(r => r.id === result.operationId && r.publication?.status === 'published' && r.publication.error === null && r.publication.sha === revision && r.publication.workCycle === assignment.workCycle)) return null;
  return result.outcomes?.find(outcome => outcome.id === scope) ?? null;
}

/** Persisted request order is admission order: only the oldest pending request may retry. */
export function refusePendingPublication(state: BodyState | null, requestId?: string, actor?: Actor) {
  const pending = state?.requests.find(r => r.publication?.status === 'pending');
  if (pending && pending.id === requestId) return;
  if (actor) refuseUnfinishedCommand(state, actor);
  if (!pending) return;
  const owner = publicationOwner(state!, pending.id);
  throw new AdmissionBusy(`Publication pending: requestId=${pending.id}; owner=${owner.role}/${owner.owner} (${owner.sessionId}) must retry the same command; wait for ${pending.id}`);
}

/** Comment evidence receipts belong to the same specialist as their decision. */
export function publicationOwner(state: BodyState, requestId: string) {
  const decision = state.decisions.find(d => d.id === requestId || `comment-${d.id}` === requestId);
  return decision ? state.decisionAssignments.find(a => a.id === decision.assignmentId)! : state.assignment!;
}

function resultOwner(result: NonNullable<BodyState['progress']>, assignment: NonNullable<BodyState['assignment']>, scope: string) {
  return result.workCycle === assignment.workCycle && result.assignmentId === assignment.id
    && result.role === assignment.role && result.sessionId === assignment.sessionId && assignment.scope.includes(scope);
}
