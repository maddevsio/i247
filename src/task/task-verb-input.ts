import { taskMetadataText as text } from '../model/task-metadata-text.js';
import { acEvidence } from '../pr/pr-body-input.js';
import { createHash } from 'node:crypto';
import { triageAction } from '../publication/github-body.js';
import { z } from 'zod';

export const positive = z.int().positive();
const base = { projectId: text, issue: positive };
export const verbInput = z.discriminatedUnion('command', [
  z.strictObject({ ...base, command: z.literal('task-assign'), purpose: text.optional(), targetRole: text, targetSession: text }),
  z.strictObject({ ...base, command: z.literal('task-release'), targetRole: text }),
  z.strictObject({ ...base, command: z.literal('task-reconcile') }),
  z.strictObject({ ...base, command: z.literal('task-triage'), action: triageAction, reason: text }),
  z.strictObject({ ...base, command: z.literal('task-start') }),
  z.strictObject({ ...base, command: z.literal('task-ready') }),
  z.strictObject({ ...base, command: z.literal('task-cleanup') }),
  z.strictObject({ ...base, command: z.literal('task-impl'), pr: positive, summary: text, notes: z.string().optional(), acEvidence: acEvidence.optional() }),
  z.strictObject({ ...base, command: z.literal('review'), pr: positive, verdict: text, notes: z.string() }),
  z.strictObject({ ...base, command: z.literal('decide'), purpose: text.optional(), pr: positive, verdict: text, notes: z.string() }),
  z.strictObject({ ...base, command: z.literal('deliver'), pr: positive }),
]);
export const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export type TaskVerbInput = z.infer<typeof verbInput>;
export type ActiveVerbInput = Exclude<TaskVerbInput, { command: 'task-cleanup' }>;
export type OwnedVerbInput = Exclude<ActiveVerbInput, { command: 'task-ready' | 'deliver' }>;

