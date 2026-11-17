import type { LocalFinding, LocalObservation } from './local-records.js';

interface Query {
  entity?: 'finding' | 'observation';
  status?: LocalFinding['status']; class?: string; source?: string;
  minAgeMs?: number; staleAfterMs: number; recentWithinMs: number;
}

/** CLI, board and sensors share selection and counts, including closed history on demand. */
export function queryLocalFindings(findings: LocalFinding[], observations: LocalObservation[], now: number, query: Query) {
  const selected = findings.filter(record =>
    (query.status === undefined || record.status === query.status) &&
    (query.class === undefined || record.class === query.class) &&
    (query.source === undefined || record.sources.some(source => source.reference.includes(query.source!)) || record.history.some(event => event.source.includes(query.source!))) &&
    (query.minAgeMs === undefined || now - Date.parse(record.createdAt) >= query.minAgeMs));
  const items = (query.entity === 'observation' ? [] : selected).map(record => ({
    ...record,
    occurrences: record.history.filter(event => event.type === 'created' || event.type === 'occurrence').length,
    ageMs: now - Date.parse(record.createdAt),
    stale: record.status !== 'closed' && now - Date.parse(record.updatedAt) >= query.staleAfterMs,
  })).sort((left, right) => left.updatedAt.localeCompare(right.updatedAt) || left.id.localeCompare(right.id));
  const selectedObservations = observations.filter(record => query.entity !== 'finding' &&
    (query.source === undefined || record.sources.some(source => source.reference.includes(query.source!))) &&
    (query.minAgeMs === undefined || record.observedAt !== null && now - Date.parse(record.observedAt) >= query.minAgeMs) &&
    (query.status === undefined && query.class === undefined || record.findings.some(id => selected.some(finding => finding.id === id))));
  const recent = selectedObservations.filter(record => record.observedAt !== null &&
    now - Date.parse(record.observedAt) >= 0 && now - Date.parse(record.observedAt) <= query.recentWithinMs);
  const unresolved = items.filter(record => record.status !== 'closed');
  return { items, observations: selectedObservations, counts: {
    total: items.length, unresolved: unresolved.length,
    repeated: unresolved.filter(record => record.occurrences > 1).length,
    stale: unresolved.filter(record => record.stale).length,
    recentObservations: recent.length, unknownObservationTimes: selectedObservations.filter(record => record.observedAt === null).length,
  } };
}
