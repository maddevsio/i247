import { finishSnapshot, verifiedSnapshot } from './state-snapshot.js';
import { requireStopped } from '../config/state/state-admission.js';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { coreStore } from '../config/state/core-store.js';
import { directoryHealth, type OwnedArea } from './directory-health.js';
import { safePath, stateSibling } from '../config/state/state-path.js';
import type { CoreState } from '../config/state/state-schema.js';


export function cleanState(config: FactoryConfig, apply: boolean, areas: OwnedArea[] = []) {
  const store = coreStore(config);
  const preview = directoryHealth(config, areas);
  const removed: string[] = [];
  const selected = preview.files.filter(file => file.eligible).map(file => file.path);
  if (apply) store.update((state) => {
    if (!state) throw new VerbRefusal('State missing; cleanup refused');
    if (preview.violations.some(line => line === 'Writer active or unknown') || !preview.complete) throw new VerbRefusal('Cleanup inventory incomplete or writer active; retry after reconciliation');
    const fresh = directoryHealth(config, areas);
    for (const file of fresh.files.filter(file => file.eligible && selected.includes(file.path))) {
      rmSync(safePath(join(store.directory, file.path))); removed.push(file.path);
    }
  });
  return { applied: apply, selected, removed, preserved: preview.files.filter(file => !file.eligible), violations: preview.violations };
}

export function resetState(config: FactoryConfig, selection: string, confirmation?: string, areas: OwnedArea[] = []) {
  const store = coreStore(config);
  if (!['all', 'handovers', 'bindings'].includes(selection)) throw new VerbRefusal('Reset requires explicit selection: all, handovers or bindings');
  const health = directoryHealth(config, areas);
  const state = store.read();
  if (!state) throw new VerbRefusal('State missing; restore snapshot or explicitly initialize with loss acknowledgement');
  const snapshot = stateSibling(config, 'snapshot');
  const preview = { selection, files: health.files, handovers: state.handovers, bindings: state.bindings, pending: state.pending,
    completedMigrationReceipts: state.migration.length, completedResolutionReceipts: Object.keys(state.resolutions ?? {}).length,
    stop: state.stop, guards: state.guards, recovery: state.recovery, snapshot, losses: 'Selected local-only records will be lost from active state; full reset also clears completed migration/resolution receipts and holds new work for OWNER resume. No reconstruction, thread restart, remote CI cancellation or external task deletion.',
    snapshotRetention: 'One recoverable snapshot; explicitly move/export or delete the prior snapshot before another reset.' };
  if (confirmation === undefined) return { applied: false, ...preview };
  if (confirmation !== `destroy:${config.id}:${selection}`) throw new VerbRefusal(`Confirm explicitly with destroy:${config.id}:${selection}`);
  if (health.violations.length) throw new VerbRefusal('Reset requires a valid complete directory inventory; resolve unknown/invalid paths first');
  return store.update((current, save) => {
    if (!current) throw new VerbRefusal('State disappeared; reset refused');
    if (current.relocation || current.restoration) throw new VerbRefusal('Another maintenance operation is pending; resume it first');
    requireStopped(current);
    stateSibling(config, 'snapshot', true);
    prepareResetSnapshot(current, store.directory, snapshot, selection, health.files.map(file => file.path), save);
    if (current.maintenance!.phase === 'snapshot') finishSnapshot(config, snapshot, current.maintenance!.files, selection, current.installation.id);
    verifiedSnapshot(config, snapshot, areas);
    const preservedStop = current.stop;
    if (selection === 'all') {
      current.lifecycle = 'uninitialized';
      current.bindings = {}; current.handovers = {}; current.configuration = { desired: null, accepted: {}, pending: [] };
      current.migration = []; delete current.resolutions; current.recovery.hold = true;
      delete current.application;
    } else if (selection === 'handovers') current.handovers = {};
    else current.bindings = {};
    current.stop = preservedStop;
    current.maintenance!.phase = 'apply';
    save(current);
    if (selection === 'all') for (const file of current.maintenance!.files.filter(file => file !== 'state.json')) rmSync(safePath(join(store.directory, file)), { force: true });
    delete current.maintenance;
    save(current);
    return { applied: true, ...preview };
  }, 'reset');
}

function prepareResetSnapshot(current: CoreState, directory: string, snapshot: string, selection: string, files: string[], save: (state: CoreState) => void) {
  const original = join(snapshot, 'state.json');
  if (!current.maintenance) {
    if (existsSync(snapshot) && !readdirSync(snapshot).length) rmdirSync(snapshot);
    if (existsSync(snapshot)) {
      if (!existsSync(original) || readFileSync(original, 'utf8') !== readFileSync(join(directory, 'state.json'), 'utf8')) throw new VerbRefusal(`Snapshot already exists: ${snapshot}; preserve/export before another reset`);
    } else {
      mkdirSync(snapshot, { mode: 0o700 });
      copyFileSync(safePath(join(directory, 'state.json')), original);
    }
    current.maintenance = { selection: selection as 'all' | 'handovers' | 'bindings', snapshot, phase: 'snapshot', files };
    save(current);
  }
  if (current.maintenance.selection !== selection || current.maintenance.snapshot !== snapshot) throw new VerbRefusal('Another reset selection pending; resume that exact operation first');
  if (current.maintenance.phase === 'apply') return;
  for (const file of current.maintenance.files.filter(file => file !== 'state.json')) {
    const target = safePath(join(snapshot, file));
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    const source = safePath(join(directory, file));
    if (existsSync(target) && !readFileSync(source).equals(readFileSync(target))) throw new VerbRefusal('Interrupted snapshot differs from source; preserve originals and reconcile explicitly');
    copyFileSync(source, target);
  }
}
