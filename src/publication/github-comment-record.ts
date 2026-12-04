import { z } from 'zod';
import { sha256DigestSchema } from '../model/sha256-digest.js';
import { bodyStateSchema, decisionScopesOverlap, type BodyState } from './github-body.js';
import { digest } from './github-requirements.js';

const fingerprint = sha256DigestSchema.nullable();
const changeSchema = z.strictObject({
  field: z.string().min(1),
  key: z.string().min(1).optional(),
  previous: fingerprint,
  value: z.json().optional(),
});
const fields = { issue: z.url(), generation: sha256DigestSchema };
const operation = z.strictObject({ ...fields, kind: z.literal('change'), at: z.iso.datetime(),
  requirements: sha256DigestSchema, assignment: fingerprint,
  changes: z.array(changeSchema).min(1) });
const checkpoint = z.strictObject({ ...fields, kind: z.literal('checkpoint'), state: bodyStateSchema });
const storage = z.strictObject({ ...fields, kind: z.literal('storage'), previous: z.int().nonnegative(), sealed: z.boolean() });
const recordSchema = z.discriminatedUnion('kind', [checkpoint, operation, storage]);
type RecordValue = z.infer<typeof recordSchema>;
type Change = z.infer<typeof changeSchema>;
const keyedFields = ['requests', 'decisions', 'decisionAssignments'] as const;
const recordPrefix = '<!-- project-24-7:issue-record:v1 ';

type Json = z.infer<ReturnType<typeof z.json>>;

function fingerprintOf(value: unknown) {
  return value === undefined ? null : digest(value);
}

function change(field: string, before: unknown, after: unknown, key?: string): Change[] {
  const previous = fingerprintOf(before);
  if (previous === fingerprintOf(after)) return [];
  return [{ field, key, previous, value: after as Json | undefined }];
}

function records(state: BodyState, field: string) {
  return new Map((state[field] as { id: string }[]).map(item => [item.id, item]));
}

function keyedChanges(before: BodyState, after: BodyState, field: typeof keyedFields[number]) {
  const old = records(before, field);
  const next = records(after, field);
  return [...new Set([...old.keys(), ...next.keys()])].flatMap(key => change(field, old.get(key), next.get(key), key));
}

/** Keep historical requirement digests while dropping copies of editable prose. */
export function commentState(state: BodyState): BodyState {
  const result = JSON.parse(JSON.stringify(state)) as BodyState;
  delete result.requirements.snapshot;
  for (const historical of result.requirementsHistory) delete historical.requirements.snapshot;
  return result;
}

export function checkpointRecord(state: BodyState, generation: string): RecordValue {
  return { issue: state.issue, generation, kind: 'checkpoint', state: commentState(state) };
}

export function transitionRecord(before: BodyState, after: BodyState, generation: string): RecordValue | null {
  before = commentState(before);
  after = commentState(after);
  const scalarFields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(field => !['version', 'updatedAt', 'issue', ...keyedFields].includes(field));
  const changes = [...scalarFields.flatMap(field => change(field, before[field], after[field])),
    ...keyedFields.flatMap(field => keyedChanges(before, after, field))];
  if (!changes.length) return null;
  return { issue: after.issue, generation, kind: 'change', at: after.updatedAt,
    requirements: before.requirements.hash, assignment: fingerprintOf(before.assignment), changes };
}

export function renderCommentRecord(record: RecordValue, message: string) {
  const encoded = Buffer.from(JSON.stringify(recordSchema.parse(record)), 'utf8').toString('base64');
  return `${message ? `${message}\n\n` : ''}${recordPrefix}${encoded} -->`;
}

export function parseCommentRecord(body: string) {
  const line = body.split('\n').at(-1)!;
  if (!line.startsWith(recordPrefix)) return null;
  const match = /^([a-zA-Z\d+/]+=*) -->$/.exec(line.slice(recordPrefix.length));
  if (!match) throw new Error('Malformed canonical issue record');
  return recordSchema.parse(JSON.parse(Buffer.from(match[1], 'base64').toString('utf8')));
}

function applyChange(state: BodyState, { field, key, previous, value }: Change) {
  if (!key) {
    if (fingerprintOf(state[field]) !== previous || ['__proto__', 'constructor', 'prototype'].includes(field)) return false;
    if (value === undefined) delete state[field];
    else state[field] = value;
    return true;
  }
  if (!keyedFields.some(name => name === field)) return false;
  const fields = records(state, field);
  if (fingerprintOf(fields.get(key)) !== previous) return false;
  if (value === undefined) fields.delete(key);
  else fields.set(key, value as { id: string });
  state[field] = [...fields.values()];
  return true;
}

export function applyCommentRecord(state: BodyState, record: Extract<RecordValue, { kind: 'change' }>) {
  if (state.requirements.hash !== record.requirements || fingerprintOf(state.assignment) !== record.assignment) return null;
  const next = structuredClone(state);
  if (!record.changes.every(item => applyChange(next, item))) return null;
  next.version++;
  next.updatedAt = record.at;
  const validated = bodyStateSchema.safeParse(next);
  if (!validated.success || conflictingDecisionScopes(validated.data)) return null;
  return validated.data;
}

function conflictingDecisionScopes(state: BodyState) {
  const active = state.decisionAssignments.filter(assignment => assignment.active);
  return active.some((assignment, index) => active.slice(index + 1).some(other => decisionScopesOverlap(assignment, other)));
}
