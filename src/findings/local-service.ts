import { millisecondsPerHour } from '../model/time-units.js';
import { threadObservationAreas } from '../sensors/thread-observation/retention.js';
import { randomUUID } from 'node:crypto';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { FactoryConfig } from '../config/config.js';
import { localRecords, writeLocalRecord } from './local-store.js';
import { queryLocalFindings } from './local-query.js';
import type { LocalFinding, LocalObservation } from './local-records.js';
import { directoryHealth } from '../state/directory-health.js';
import { findingAreas } from './local-areas.js';

const defaultStaleHours = 24;
const defaultRecentHours = 24;
const closureQuietHours = 24;

type Values = Record<string, string | boolean | undefined>;
const states: LocalFinding['status'][] = ['open', 'fixing', 'verifying', 'closed'];

export function localInventory(config: FactoryConfig, now: number, values: Values = {}) {
  let health: ReturnType<typeof directoryHealth> | null = null;
  try {
    health = directoryHealth(config, [...findingAreas(), ...threadObservationAreas()], now);
    const records = localRecords(config, health);
    return { status: 'observed' as const, reason: null, health: records.health,
      ...queryLocalFindings(records.findings, records.observations, now, {
        entity: values.entity as 'finding' | 'observation' | undefined,
        status: values.status as LocalFinding['status'] | undefined, class: values.class as string | undefined,
        source: values.source as string | undefined, minAgeMs: values['min-age-hours'] === undefined ? undefined : Number(values['min-age-hours']) * millisecondsPerHour,
        staleAfterMs: Number(values['stale-hours'] ?? defaultStaleHours) * millisecondsPerHour, recentWithinMs: Number(values['recent-hours'] ?? defaultRecentHours) * millisecondsPerHour,
      }) };
  } catch (error) {
    return { status: 'unknown' as const, reason: String(error), health, items: [], observations: [], counts: null };
  }
}

function required(values: Values, name: string) {
  if (typeof values[name] !== 'string' || !values[name].trim()) throw new VerbRefusal(`Local finding operation requires --${name}`);
  return values[name] as string;
}

function links(value: string | boolean | undefined) {
  return value === undefined ? [] : String(value).split(',').map(item => item.trim());
}

function transition(record: LocalFinding, status: LocalFinding['status'], evidence: string, at: string) {
  const next = states[states.indexOf(record.status) + 1];
  if (status !== next && !(status === 'verifying' && record.status === 'verifying')) throw new VerbRefusal(`Invalid finding status transition ${record.status} → ${status}; next allowed: ${next ?? 'occurrence to reopen'}`);
  if (status === 'closed' && (!record.verification || Date.parse(at) - Date.parse(record.verification.at) < closureQuietHours * millisecondsPerHour)) throw new VerbRefusal('Closure requires runtime verification evidence and 24 hours without recurrence');
  record.status = status;
  if (status === 'verifying') record.verification = { at, evidence };
}

function changeFinding(record: LocalFinding, values: Values, evidence: string, source: string, at: string) {
  if (Date.parse(record.updatedAt) > Date.parse(at)) throw new VerbRefusal('Finding has newer evidence than the current clock');
  const operation = values.operation;
  if (operation === 'status') transition(record, required(values, 'status') as LocalFinding['status'], evidence, at);
  if (operation === 'occurrence') { record.status = 'open'; record.verification = null; }
  if (operation === 'update') {
    if (values.title !== undefined) record.title = String(values.title);
    if (values.problem !== undefined) record.problem = String(values.problem);
    if (values.class !== undefined) record.class = String(values.class);
  }
  if (values['fixed-by'] !== undefined) record.fixes = links(values['fixed-by']);
  if (values['next-verification'] !== undefined) record.nextVerification = String(values['next-verification']);
  record.updatedAt = at;
  const type = operation === 'status' || operation === 'occurrence' ? operation : 'updated';
  record.history.push({ at, type, status: record.status, evidence, source });
  return record;
}

/** Recurring commands only; historical transfer is deliberately outside this product service. */
export function changeLocalFinding(config: FactoryConfig, values: Values, evidence: string, now: number) {
  const at = new Date(now).toISOString(), source = String(values.source ?? `local:${values.role}:${values.session}`);
  return writeLocalRecord(config, records => {
    if (values.operation === 'observe') {
      const record: LocalObservation = { schemaVersion: 1, kind: 'observation', id: `O-${randomUUID()}`, text: evidence,
        observedAt: values['observed-at'] === undefined ? null : String(values['observed-at']), recordedAt: at,
        classification: (values.classification ?? 'unknown') as LocalObservation['classification'], findings: links(values['finding-ids']),
        sources: [{ reference: source, text: evidence, recordedAt: at }] };
      if (record.observedAt && Date.parse(record.observedAt) > now) throw new VerbRefusal('Observation cannot claim a future occurrence');
      return record;
    }
    if (values.operation !== 'create') {
      const id = required(values, 'id'), record = records.findings.find(item => item.id === id);
      if (!record) throw new VerbRefusal('Unknown local finding ID');
      return changeFinding(record, values, evidence, source, at);
    }
    return { schemaVersion: 1, kind: 'finding', id: `F-${randomUUID()}`, class: required(values, 'class'), title: required(values, 'title'),
      problem: String(values.problem ?? values.title), status: 'open', createdAt: at, updatedAt: at,
      fixes: links(values['fixed-by']), sources: [{ reference: source, text: evidence, recordedAt: at }],
      history: [{ at, type: 'created', status: 'open', evidence, source }], verification: null,
      nextVerification: values['next-verification'] === undefined ? null : String(values['next-verification']) };
  });
}
