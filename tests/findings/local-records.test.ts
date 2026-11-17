import { expect, it } from 'vitest';
import { localFindingSchema, localObservationSchema } from '../../src/findings/local-records.js';

const at = '2026-11-17T00:00:00.000Z';

it('requires versioned observations with explicit unknown time and preserves ambiguous raw sources', () => {
  const input = { schemaVersion: 1, kind: 'observation', id: 'O-445-comment-1', text: 'Unclassified source', observedAt: null,
    recordedAt: at, classification: 'unknown', findings: [],
    sources: [{ reference: 'https://github.com/maddevsio/i247/issues/445#issuecomment-1', text: 'Exact historical text', recordedAt: null }] };
  expect(localObservationSchema.parse(input)).toEqual(input);
  for (const change of [{ id: '../escape' }, { schemaVersion: 2 }, { observedAt: 'yesterday' }, { classification: 'fixed' }, { extra: true }]) {
    expect(localObservationSchema.safeParse({ ...input, ...change }).success).toBe(false);
  }
});

it('requires finding history and keeps original source status separate from current lifecycle', () => {
  const input = { schemaVersion: 1, kind: 'finding', id: 'F-142-1', class: 'race', title: 'Overwrite', problem: 'Lost update',
    status: 'open', createdAt: at, updatedAt: at, fixes: [],
    sources: [{ reference: 'https://github.com/maddevsio/i247/issues/142', text: 'closed in historical source', recordedAt: at }],
    history: [{ at, type: 'occurrence', status: 'open', evidence: 'Recurrence observed', source: 'live run' }],
    verification: { at, evidence: 'Prior runtime verification retained' }, nextVerification: null };
  expect(localFindingSchema.parse(input)).toEqual(input);
  for (const change of [{ history: [] }, { status: 'resolved' }, { schemaVersion: 2 }, { id: '/outside' }, { verification: { at, evidence: '' } }]) {
    expect(localFindingSchema.safeParse({ ...input, ...change }).success).toBe(false);
  }
});
