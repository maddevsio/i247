import { expect, it } from 'vitest';
import { queryLocalFindings } from '../../src/findings/local-query.js';
import { localFindingSchema, localObservationSchema } from '../../src/findings/local-records.js';

const at = '2026-11-17T00:00:00.000Z';
const now = Date.parse(at), day = 86400000;
const query = { staleAfterMs: day, recentWithinMs: day };

function finding(id: string, status = 'open', updatedAt = at) {
  return localFindingSchema.parse({ schemaVersion: 1, kind: 'finding', id, class: 'race', title: 'Lost update',
    problem: 'A concurrent writer overwrote a newer record', status, createdAt: '2026-11-15T00:00:00.000Z', updatedAt,
    sources: [{ reference: 'https://github.com/maddevsio/i247/issues/142#row-1', text: 'Original problem and status', recordedAt: null }],
    fixes: ['#753'], history: [{ at, type: 'created', status: 'open', evidence: 'Observed lost update', source: 'live run' }],
    verification: null, nextVerification: 'Exercise the concurrent path after delivery' });
}

it('shares unresolved, repeated, stale and observation counts without treating a fix as verification', () => {
  const open = finding('F-142-1', 'fixing', '2026-11-15T00:00:00.000Z');
  open.history.push({ at, type: 'occurrence', status: 'fixing', evidence: 'Lost again', source: 'second live run' });
  const closed = finding('F-142-2', 'closed');
  const observations = [null, at, '2026-11-14T00:00:00.000Z', '2026-11-18T00:00:00.000Z'].map((observedAt, index) =>
    localObservationSchema.parse({ schemaVersion: 1, kind: 'observation', id: `O-${index}`, text: 'Raw observation',
      observedAt, recordedAt: at, classification: 'unknown', findings: [], sources: [] }));
  const result = queryLocalFindings([closed, open], observations, now, query);
  expect(result.counts).toEqual({ total: 2, unresolved: 1, repeated: 1, stale: 1, recentObservations: 1, unknownObservationTimes: 1 });
  expect(result.items.map(item => item.id)).toEqual(['F-142-1', 'F-142-2']);
  expect(result.items[0]).toMatchObject({ fixes: ['#753'], status: 'fixing', verification: null, occurrences: 2 });
  expect(result.observations[0].classification).toBe('unknown');
});

it('filters canonical entities by lifecycle, class, source and age while retaining original evidence', () => {
  const record = finding('F-1');
  const matching = { ...query, status: 'open' as const, class: 'race', source: 'issues/142', minAgeMs: 2 * day };
  expect(queryLocalFindings([record], [], now, matching).items[0]).toMatchObject(record);
  for (const filter of [{ status: 'closed' as const }, { class: 'loss' }, { source: 'issues/445' }, { minAgeMs: 3 * day }]) {
    expect(queryLocalFindings([record], [], now, { ...query, ...filter }).items).toEqual([]);
  }
  const result = queryLocalFindings([finding('F-2'), record], [], now, query);
  expect(result.items.map(item => item.id)).toEqual(['F-1', 'F-2']);
  expect(result.items.every(item => !item.stale)).toBe(true);
  expect(record).not.toHaveProperty('occurrences');
});

it('filters observation sources, known age and linked finding class without inventing observation time', () => {
  const record = finding('F-1');
  const observed = localObservationSchema.parse({ schemaVersion: 1, kind: 'observation', id: 'O-1', text: 'Observed signal',
    observedAt: '2026-11-16T00:00:00.000Z', recordedAt: at, classification: 'unknown', findings: [record.id],
    sources: [{ reference: 'https://github.com/maddevsio/i247/issues/445', text: 'Original signal', recordedAt: null }] });
  expect(queryLocalFindings([record], [observed], now, { ...query, entity: 'observation' }).items).toEqual([]);
  expect(queryLocalFindings([record], [observed], now, { ...query, entity: 'finding' }).observations).toEqual([]);
  expect(queryLocalFindings([record], [observed], now, { ...query, class: 'race' }).observations).toEqual([observed]);
  for (const filter of [{ class: 'loss' }, { source: 'issues/142' }, { minAgeMs: 2 * day }]) {
    expect(queryLocalFindings([record], [observed], now, { ...query, ...filter }).observations).toEqual([]);
  }
  expect(queryLocalFindings([record], [{ ...observed, observedAt: null }], now, { ...query, minAgeMs: day }).observations).toEqual([]);
});
