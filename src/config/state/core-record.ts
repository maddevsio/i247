import { lstatSync, readFileSync } from 'node:fs';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { coreStateSchema, type CoreState } from './schema.js';
import { safePath } from './path.js';

/** Valid sections remain evidence even when another section cannot be decoded. */
export class InvalidCoreRecord extends VerbRefusal {
  constructor(message: string, readonly evidence: Partial<CoreState> = {}, readonly identity: Partial<CoreState['installation']> = {}) { super(message); }
}

function invalidRecord(input: unknown) {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  if (typeof raw.schemaVersion === 'number' && raw.schemaVersion !== 1) throw new VerbRefusal('Unsupported managed state schema version; use its owning migration before recovery');
  const evidence: Record<string, unknown> = {}, identity: Record<string, unknown> = {};
  for (const key of ['installation', 'guards', 'stop', 'pending', 'application', 'configuration', 'ownerProfiles', 'maintenance', 'restoration', 'relocation', 'bindings', 'handovers', 'migration', 'resolutions', 'schedules'] as const) {
    const parsed = coreStateSchema.shape[key].safeParse(raw[key]);
    if (parsed.success) evidence[key] = parsed.data;
  }
  const installation = raw.installation && typeof raw.installation === 'object' ? raw.installation as Record<string, unknown> : {};
  for (const [key, schema] of Object.entries(coreStateSchema.shape.installation.shape)) {
    const parsed = schema.safeParse(installation[key]);
    if (parsed.success) identity[key] = parsed.data;
  }
  return new InvalidCoreRecord('Invalid managed state schema; preserve originals and use state restore/import; consumption, bindings and local-only records are unknown', evidence as Partial<CoreState>, identity);
}

/** Read the single bounded core; unexpected filesystem types are never treated as lost data. */
export function readCoreRecord(path: string, maxBytes: number): CoreState | undefined {
  const info = lstatSync(safePath(path), { throwIfNoEntry: false });
  if (info && !info.isFile()) throw new VerbRefusal('Core state must be a regular file; preserve the unexpected owned type before recovery');
  if (info && info.size > maxBytes) throw new VerbRefusal('Core state exceeds its finite area byte budget; preserve original and recover explicitly');
  let source;
  try { source = readFileSync(path, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  let input: unknown;
  try { input = JSON.parse(source); }
  catch { throw new InvalidCoreRecord('Corrupt managed state; preserve original and restore/import explicitly; local-only records unknown'); }
  const parsed = coreStateSchema.safeParse(input);
  if (!parsed.success) throw invalidRecord(input);
  return parsed.data;
}

/** Preserve valid STOP and outstanding facts; recovery cannot infer their completion. */
export function preserveRecoveryEvidence(target: CoreState, evidence: Partial<CoreState>) {
  if (evidence.ownerProfiles) target.ownerProfiles = evidence.ownerProfiles;
  if (evidence.stop) target.stop = evidence.stop;
  for (const pending of evidence.pending ?? []) {
    const existing = target.pending.find(record => record.id === pending.id);
    if (existing && existing.obligation !== pending.obligation) throw new VerbRefusal('Pending obligation conflict; preserve both sources before recovery');
    if (!existing) target.pending.push(pending);
  }
  if (evidence.application) {
    const application = { ...evidence.application, latestConsumedRevision: null };
    if (target.application?.pending.length && JSON.stringify({ ...target.application, latestConsumedRevision: null }) !== JSON.stringify(application)) throw new VerbRefusal('Application receipt conflict; preserve both pending consumer snapshots before recovery');
    target.application = application;
  }
  preserveRecoverySessions(target, evidence);
}

function preserveRecoverySessions(target: CoreState, evidence: Partial<CoreState>) {
  target.bindings = { ...target.bindings, ...evidence.bindings };
  for (const [key, record] of Object.entries(evidence.handovers ?? {})) {
    if (!target.handovers[key] || Date.parse(target.handovers[key].recordedAt) < Date.parse(record.recordedAt)) target.handovers[key] = record;
  }
  for (const record of evidence.migration ?? []) if (!target.migration.some(existing => existing.source === record.source && existing.digest === record.digest)) target.migration.push(record);
  target.resolutions = { ...target.resolutions, ...evidence.resolutions };
  if (evidence.schedules) target.schedules = { ...target.schedules, ...evidence.schedules };
}
