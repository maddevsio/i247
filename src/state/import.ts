import { lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { coreStateSchema, legacyBindingRecords, type CoreState } from '../config/state/schema.js';
import { safePath } from '../config/state/path.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const importSchema = coreStateSchema.pick({ pending: true, stop: true, handovers: true, application: true, guards: true }).partial().extend({
  bindings: legacyBindingRecords.optional(),
  acknowledgeUnknown: z.literal(true).optional(),
  schemaVersion: z.literal(1), project: z.string().min(1), observedAt: z.iso.datetime(), source: z.string().trim().min(1),
});
type Records = z.infer<typeof importSchema>;

function mergePending(state: CoreState, records: Records) {
  for (const incoming of records.pending ?? []) {
    const existing = state.pending.find(record => record.id === incoming.id);
    if (existing && existing.obligation !== incoming.obligation) throw new VerbRefusal('Pending obligation conflict; preserve both sources and reconcile explicitly');
    if (!existing) state.pending.push(incoming);
  }
  if (state.stop?.active && records.stop && !records.stop.active) throw new VerbRefusal('Import cannot clear an active OWNER STOP');
  if (records.stop) state.stop = records.stop;
  if (!records.application) {
    return;
  }

  if (state.application && JSON.stringify(state.application) !== JSON.stringify(records.application)) throw new VerbRefusal('Application receipt conflict; preserve active consumer snapshots');
  state.application = records.application;
}

function mergeSessions(state: CoreState, records: Records, maxHandovers: number) {
  for (const [key, binding] of Object.entries(records.bindings ?? {})) {
    if (Object.hasOwn(state.bindings, key) && state.bindings[key].threadId !== binding.threadId) throw new VerbRefusal('Binding conflict; use explicit observed session replacement instead of source import');
    if (!Object.hasOwn(state.bindings, key)) state.bindings[key] = binding;
  }
  for (const [key, checkpoint] of Object.entries(records.handovers ?? {})) {
    if (key !== JSON.stringify([checkpoint.role, checkpoint.session])) throw new VerbRefusal('Checkpoint key must name its actual role/session');
    if (!state.handovers[key] || Date.parse(state.handovers[key].recordedAt) < Date.parse(checkpoint.recordedAt)) state.handovers[key] = checkpoint;
  }
  if (Object.keys(state.handovers).length > maxHandovers) throw new VerbRefusal('Handover import exceeds configured bound; no checkpoints removed');
}

function recoverImportTarget(config: FactoryConfig, records: Records, source: string) {
  const store = coreStore(config);
  let existing;
  try { existing = store.read(); }
  catch (error) { if (!records.acknowledgeUnknown) throw error; }
  if (!existing && records.acknowledgeUnknown) store.recover(records.guards ?? {}, source);
  return store;
}

/** Explicit source import merges known facts and never removes STOP, loans or unresolved records. */
export function importStateRecords(config: FactoryConfig, source?: string, apply = false) {
  if (!source) throw new VerbRefusal('Import requires an explicit observed-record JSON source');
  const path = safePath(source);
  const info = lstatSync(path);
  if (!info.isFile()) throw new VerbRefusal('Import requires a regular observed-source file');
  if (info.size > config.state.maxAreaBytes) throw new VerbRefusal('Import exceeds the finite area byte budget');
  const content = readFileSync(path, 'utf8');
  const records = importSchema.parse(JSON.parse(content));
  if (records.project !== config.id || Date.parse(records.observedAt) > Date.now()) throw new VerbRefusal('Import project/time does not match observed installation facts');
  const digest = createHash('sha256').update(content).digest('hex');
  const preview = { source: path, provenance: records.source, digest, bindings: Object.keys(records.bindings ?? {}), handovers: Object.keys(records.handovers ?? {}), pending: records.pending ?? [], stop: records.stop ?? null };
  if (!apply) return { applied: false, ...preview };
  const recoverySource = `import:${path}`;
  const store = recoverImportTarget(config, records, recoverySource);
  return store.update((state, save) => {
    if (!state) throw new VerbRefusal('Initialize/restore explicitly before source import; existing loss/unknown must be acknowledged');
    if (state.restoration && state.restoration.source !== recoverySource) throw new VerbRefusal('Another recovery source is pending; resume its recorded snapshot or observed-source import');
    if (state.migration.some(record => record.digest === digest)) {
      if (state.restoration) throw new VerbRefusal('Source receipt predates lost state; reobserve the actual facts and update the source observation before completing recovery. Originals and recovery hold preserved');
      return { applied: false, alreadyImported: true, ...preview };
    }
    mergePending(state, records);
    mergeSessions(state, records, config.state.maxHandovers);
    state.recovery = { hold: state.recovery.hold, status: 'unknown', source: `Imported ${path}; external obligations require reconciliation`, at: null };
    state.migration.push({ source: path, digest, importedAt: new Date().toISOString() });
    delete state.restoration;
    save(state);
    return { applied: true, ...preview };
  }, 'restore');
}
