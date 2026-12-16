import { taskMetadataText as text } from '../model/task-metadata-text.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { z } from 'zod';
import * as decisionNotes from '../config/decision-notes.js';
import { checkpointFactsSchema, progressSchema, triageAction } from '../publication/github-body.js';


export const sha = commitShaSchema;

const base = { projectId: text, issue: githubNumberSchema, expectedVersion: z.int().nonnegative(), requestId: text };

export const retryInput = z.strictObject({ projectId: text, issue: githubNumberSchema, requestId: text, action: z.literal('retry') });

const assignmentScopeLimit = 30;
const acceptanceEvidenceLimit = 20;
const assignmentReference = z.union([z.url().startsWith('t3-thread://'), z.url().startsWith('orca-session://')]);
const scope = z.array(text).min(1).max(assignmentScopeLimit).refine(v => new Set(v).size === v.length, 'Duplicate scope');

export const githubUpdateInput = z.discriminatedUnion('action', [retryInput,
  z.strictObject({ ...base, action: z.literal('reconcile') }),
  z.strictObject({ ...base, action: z.literal('triage'), decision: triageAction, reason: text }),
  z.strictObject({ ...base, action: z.literal('release'), assignmentId: text, workCycle: z.int().positive(), disposition: z.enum(['stopped', 'completed']), reason: text, reference: z.url() }),
  z.strictObject({ ...base, action: z.literal('assign'), targetId: text, targetOwner: text, targetRole: text, targetSession: text, targetReference: assignmentReference, scope }),
  z.strictObject({ ...base, action: z.literal('progress'), pr: githubNumberSchema, workCycle: z.int().positive(), progress: progressSchema.omit({ at: true, role: true, sessionId: true, assignmentId: true, operationId: true, workCycle: true, requirementsHash: true, substantiveHash: true }) }),
  z.strictObject({ ...base, action: z.literal('start'), assignmentId: text, workCycle: z.int().positive(), facts: checkpointFactsSchema }),
  z.strictObject({ ...base, action: z.literal('checkpoint'), assignmentId: text, workCycle: z.int().positive(), facts: checkpointFactsSchema, progress: text.nullable() }),
  z.strictObject({ ...base, action: z.literal('assign-decision'), purpose: z.string().regex(/^[a-z][a-z0-9_-]*$/), targetId: text,
    targetOwner: text, targetRole: text, targetSession: text, targetReference: assignmentReference, scope }),
  z.strictObject({ ...base, action: z.literal('rework'), pr: githubNumberSchema, workCycle: z.int().positive() }),
]);

export const githubDecisionInput = z.discriminatedUnion('action', [retryInput,
  z.strictObject({ ...base, action: z.literal('record'), assignmentId: text, purpose: z.string().regex(/^[a-z][a-z0-9_-]*$/), pr: githubNumberSchema,
    sha, workCycle: z.int().positive(), scope, verdict: z.enum(['passed', 'failed', 'blocked']), evidence: z.array(z.url()).min(1).max(acceptanceEvidenceLimit), reason: decisionNotes.decisionNotesSchema }),
  z.strictObject({ ...base, action: z.literal('revoke'), decisionId: text }),
  z.strictObject({ ...base, action: z.literal('link-comment'), decisionId: text, reference: z.url() }),
]);

export type Update = Exclude<z.infer<typeof githubUpdateInput>, { action: 'retry' }>;

export type Decision = Exclude<z.infer<typeof githubDecisionInput>, { action: 'retry' }>;

export const issueResponse = z.object({ number: z.number(), body: z.string(), html_url: z.url() });

export type IssueResponse = z.infer<typeof issueResponse>;
