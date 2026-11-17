import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stringify } from 'yaml';
import { readTrackedConfig } from '../config/tracked-config.js';
import { applyOperational } from '../config/operational-values.js';
import { readOperational, removeOperational } from '../config/operational-store.js';
import { applicationStateSchema } from '../config/config-application.js';
import { acquireLock } from '../platform/node-lock.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { coreStore } from '../config/state/core-store.js';
import { resolveBinding } from '../config/state/bindings.js';
import { safePath, primaryRoot } from '../config/state/state-path.js';

const bindingKeys = ['scheduling.threads', 'supervisor.threadId', 'deliveryAuthority.threadId'];
function pins(config: ReturnType<typeof readTrackedConfig>) {
  const entries = Object.entries(config.scheduling?.threads ?? {});
  if (config.supervisor?.threadId) entries.push(['supervision', config.supervisor.threadId]);
  if (config.deliveryAuthority?.threadId) entries.push(['delivery-authority', config.deliveryAuthority.threadId]);
  return entries;
}

function migrationPlan(path: string, choice: string, removeBindings: boolean) {
  if (!['preserve-pins', 'adopt-runtime-bindings'].includes(choice)) throw new VerbRefusal('Migration requires explicit preserve-pins or adopt-runtime-bindings choice; other installations must not assume accidental pins');
  const tracked = readTrackedConfig(path), backup = safePath(`${path}.migration-original`);
  const migrated = !tracked.operational && existsSync(backup);
  const legacy = migrated ? readTrackedConfig(backup) : tracked;
  if (legacy.id !== tracked.id || legacy.root !== tracked.root) throw new VerbRefusal('Migration original identity mismatch');
  const overlay = !migrated || removeBindings ? readOperational(legacy, legacy.id, path) : {};
  const desired = migrated ? tracked : applyOperational(tracked, tracked.id, overlay);
  const store = coreStore(desired);
  const previous = migrated ? store.read()?.migration.findLast(record => record.source === resolve(path) && record.bindings) : undefined;
  if (migrated && !previous) throw new VerbRefusal('Migration receipt absent; preserve both configuration versions and import observed sources explicitly');
  const bindingEntries = previous?.bindings ? Object.entries(previous.bindings) : pins(desired);
  const legacyKey = createHash('sha256').update(JSON.stringify([resolve(path), tracked.id])).digest('hex');
  const legacyApplication = safePath(join(primaryRoot(desired.root), '.state', 'config-application', `${legacyKey}.json`));
  const application = !migrated && existsSync(legacyApplication) ? applicationStateSchema.parse(JSON.parse(readFileSync(legacyApplication, 'utf8'))) : undefined;
  const digest = previous?.digest ?? createHash('sha256').update(JSON.stringify([desired, application])).digest('hex');
  const preview = { source: resolve(path), digest, operationalKeys: Object.keys(overlay), bindings: bindingEntries, choice,
    application: Boolean(application), preserved: ['STOP/pending in existing core', 'original config', 'original application receipts', 'existing sessions'],
    remaining: ['Legacy schedule/notify receipts and publication/queue journals remain at inventoried paths', 'Existing GitHub handovers move in #748; import explicitly, never resurrect archived findings'] };
  return { path, backup, tracked, legacy, migrated, overlay, desired, bindingEntries, choice, store, application, digest, preview };
}
type Migration = ReturnType<typeof migrationPlan>;

function importCore(plan: Migration) {
  const { store, path, bindingEntries, choice, application, digest } = plan;
  if (!store.read()) throw new VerbRefusal('Initialize/restore installation explicitly before migration; missing STOP, pending actions and bindings remain unknown');
  store.update((state, save) => {
    if (!state) throw new VerbRefusal('Core disappeared during migration');
    if (application && !state.application) state.application = application;
    if (application && JSON.stringify(state.application) !== JSON.stringify(application)) throw new VerbRefusal('Existing application receipts differ; preserve both and reconcile explicitly');
    if (choice === 'adopt-runtime-bindings') for (const [key, threadId] of bindingEntries) {
      const registered = state.bindings[key];
      if (registered && registered.threadId !== threadId) throw new VerbRefusal(`Binding conflict ${key}; reconcile existing state before migration`);
      state.bindings[key] = registered ?? { threadId, source: `explicit migration:${resolve(path)}`, observedAt: new Date().toISOString(), status: 'registered' };
    }
    if (!state.migration.some(record => record.digest === digest)) state.migration.push({ source: resolve(path), digest, importedAt: new Date().toISOString(), bindings: Object.fromEntries(bindingEntries) });
    save(state);
  });
}

function verifyBindings(plan: Migration) {
  if (plan.choice !== 'adopt-runtime-bindings') return;
  const { desired } = plan;
  if (desired.scheduling) desired.scheduling.threads = {};
  if (desired.supervisor) delete desired.supervisor.threadId;
  if (desired.deliveryAuthority) delete desired.deliveryAuthority.threadId;
  for (const [key, threadId] of plan.bindingEntries) {
    const binding = resolveBinding(desired, key);
    if (binding.threadId !== threadId || binding.provenance !== 'runtime-registered') throw new VerbRefusal('Controlled binding resolution readback mismatch; legacy sources preserved');
  }
}

function deleteLegacyBindings(plan: Migration) {
  if (!plan.legacy.operational) return;
  const id = `legacy-binding-removal:${plan.digest}`;
  plan.store.update((state, save) => {
    if (!state!.pending.some(record => record.id === id)) state!.pending.push({ id, source: resolve(plan.path), obligation: 'Verify deletion of explicitly obsolete legacy binding variables' });
    save(state!);
  });
  // Each file-store deletion reads the latest map so a later delete cannot restore an earlier key.
  for (const key of bindingKeys) removeOperational(plan.legacy, plan.path, key, readOperational(plan.legacy, plan.legacy.id, plan.path));
  const remaining = readOperational(plan.legacy, plan.legacy.id, plan.path);
  if (bindingKeys.some(key => Object.hasOwn(remaining, key))) throw new VerbRefusal('Legacy binding deletion readback unverified; pending receipt retained');
  plan.store.update((state, save) => { state!.pending = state!.pending.filter(record => record.id !== id); save(state!); });
}

/** State readback precedes config cutover; external deletion follows verified config readback. */
export function migrateInstallation(path: string, apply: boolean, choice: string, removeBindings = false) {
  if (removeBindings && choice !== 'adopt-runtime-bindings') throw new VerbRefusal('Legacy binding deletion requires explicit adopt-runtime-bindings choice');
  if (!apply) return { applied: false, ...migrationPlan(path, choice, removeBindings).preview };
  const release = acquireLock(`${resolve(path)}.lock`);
  if (!release) throw new VerbRefusal('Configuration migration writer active; retry');
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const plan = migrationPlan(path, choice, removeBindings);
    importCore(plan);
    verifyBindings(plan);
    if (!existsSync(plan.backup)) writeFileSync(plan.backup, readFileSync(path), { flag: 'wx', mode: 0o600 });
    delete plan.desired.operational;
    writeFileSync(temporary, stringify(plan.desired), { flag: 'wx', mode: 0o600 });
    readTrackedConfig(temporary);
    renameSync(temporary, path);
    const selected = readTrackedConfig(path);
    for (const [key, threadId] of plan.choice === 'adopt-runtime-bindings' ? plan.bindingEntries : []) {
      if (resolveBinding(selected, key).threadId !== threadId) throw new VerbRefusal('Selected config binding readback mismatch; external sources retained');
    }
    if (removeBindings) deleteLegacyBindings(plan);
    return { applied: true, backup: plan.backup, ...plan.preview };
  } finally { rmSync(temporary, { force: true }); release(); }
}
