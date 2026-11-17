import { observeInvocation } from './state-guards.js';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { readTrackedConfig } from '../config/tracked-config.js';
import { selectedConfigSource } from '../config/config-source.js';
import { applyOperational } from '../config/operational-values.js';
import { readOperational, removeOperational } from '../config/operational-store.js';
import { applicationStateSchema } from '../config/config-application.js';
import { acquireLock } from '../platform/node-lock.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { coreStore } from '../config/state/core-store.js';
import { resolveBinding } from '../config/state/bindings.js';
import { safePath, primaryRoot } from '../config/state/state-path.js';
import { migrateLegacyConfig } from '../config/legacy-config.js';
import type { FactoryConfig } from '../config/config.js';

const bindingKeys = ['scheduling.threads', 'supervisor.threadId', 'deliveryAuthority.threadId'];
function pins(config: ReturnType<typeof readTrackedConfig>) {
  const entries = Object.entries(config.scheduling?.threads ?? {});
  if (config.supervisor?.threadId) entries.push(['supervision', config.supervisor.threadId]);
  if (config.deliveryAuthority?.threadId) entries.push(['delivery-authority', config.deliveryAuthority.threadId]);
  return entries;
}

function legacySources(path: string, removeBindings: boolean) {
  const tracked = readTrackedConfig(path), backup = safePath(`${path}.migration-original`);
  const migrated = !tracked.operational && existsSync(backup);
  const legacy = migrated ? readTrackedConfig(backup) : tracked;
  if (legacy.id !== tracked.id || legacy.root !== tracked.root) throw new VerbRefusal('Migration original identity mismatch');
  const overlay = !migrated || removeBindings ? readOperational(legacy, legacy.id, path) : {};
  const desired = migrated ? tracked : applyOperational(tracked, tracked.id, overlay);
  const store = coreStore(desired);
  const previous = migrated ? store.read()?.migration.findLast(record => record.source === resolve(path) && record.bindings) : undefined;
  if (migrated && !previous) throw new VerbRefusal('Migration receipt absent; preserve both configuration versions and import observed sources explicitly');
  return { tracked, backup, migrated, legacy, overlay, desired, store, previous };
}

function legacyApplicationRecords(path: string, config: ReturnType<typeof readTrackedConfig>) {
  const roots = [...new Set([config.root, primaryRoot(config.root)])];
  const sources = [...new Set([resolve(path), selectedConfigSource(config) ?? resolve(path)])];
  const paths = roots.flatMap(root => sources.map(source => {
    const key = createHash('sha256').update(JSON.stringify([source, config.id])).digest('hex');
    return safePath(join(root, '.state', 'config-application', `${key}.json`));
  })).filter(candidate => existsSync(candidate));
  const records = paths.map(candidate => {
    if (existsSync(`${candidate}.lock`)) throw new VerbRefusal('Legacy application writer active or unknown; resume migration after its owner finishes');
    const info = lstatSync(candidate);
    if (!info.isFile()) throw new VerbRefusal('Legacy application receipt must be a regular file');
    if (info.size > config.state.maxAreaBytes) throw new VerbRefusal('Legacy application receipt exceeds area budget; originals preserved');
    return applicationStateSchema.parse(JSON.parse(readFileSync(candidate, 'utf8')));
  });
  if (records.some(record => JSON.stringify(record) !== JSON.stringify(records[0]))) throw new VerbRefusal('Conflicting primary/worktree application receipts; preserve all and explicitly reconcile/import observed sources before migration');
  return { paths, application: records[0] };
}

function migrationPlan(path: string, choice: string, removeBindings: boolean) {
  if (!['preserve-pins', 'adopt-runtime-bindings'].includes(choice)) throw new VerbRefusal('Migration requires explicit preserve-pins or adopt-runtime-bindings choice; other installations must not assume accidental pins');
  const { tracked, backup, migrated, legacy, overlay, desired, store, previous } = legacySources(path, removeBindings);
  const bindingEntries = previous?.bindings ? Object.entries(previous.bindings) : pins(desired);
  const { paths: applicationSources, application } = migrated ? { paths: [], application: undefined } : legacyApplicationRecords(path, tracked);
  const digest = previous?.digest ?? createHash('sha256').update(JSON.stringify([desired, application])).digest('hex');
  const preview = { source: resolve(path), digest, operationalKeys: Object.keys(overlay), bindings: bindingEntries, choice,
    application: Boolean(application), applicationSources, preserved: ['STOP/pending in existing core', 'original config', 'original application receipts', 'existing sessions'],
    remaining: ['Legacy schedule/notify receipts and publication/queue journals remain at inventoried paths', 'Existing GitHub handovers move in #748; import explicitly, never resurrect archived findings'] };
  return { path, backup, tracked, legacy, migrated, overlay, desired, bindingEntries, choice, store, application, digest, preview };
}
type Migration = ReturnType<typeof migrationPlan>;

/** Runtime paths are resolved; desired YAML retains the selected file's portable input paths. */
function migrationText(plan: Migration) {
  const raw = migrateLegacyConfig(parse(readFileSync(plan.path, 'utf8'))) as { root: string; capacitySource?: FactoryConfig['capacitySource'] };
  return stringify({ ...plan.desired, root: raw.root, ...(raw.capacitySource ? { capacitySource: raw.capacitySource } : {}) });
}

function importCore(plan: Migration) {
  const { store, path, bindingEntries, choice, application, digest } = plan;
  if (!store.read()) throw new VerbRefusal('Initialize/restore installation explicitly before migration; missing STOP, pending actions and bindings remain unknown');
  store.update((state, save) => {
    if (!state) throw new VerbRefusal('Core disappeared during migration');
    if (application && !state.application) state.application = application;
    if (application && JSON.stringify(state.application) !== JSON.stringify(application)) throw new VerbRefusal('Existing application receipts differ; preserve both and reconcile explicitly');
    if (choice === 'adopt-runtime-bindings') for (const [key, threadId] of bindingEntries) {
      const registered = Object.hasOwn(state.bindings, key) ? state.bindings[key] : undefined;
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
    observeInvocation(plan.desired, 'Actual configuration migration writer');
    importCore(plan);
    verifyBindings(plan);
    if (!existsSync(plan.backup)) writeFileSync(plan.backup, readFileSync(path), { flag: 'wx', mode: 0o600 });
    delete plan.desired.operational;
    writeFileSync(temporary, migrationText(plan), { flag: 'wx', mode: 0o600 });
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
