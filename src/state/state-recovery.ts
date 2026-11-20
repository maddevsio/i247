import { persistedLimits } from '../config/state/state-schema.js';
import { readGuardEvidence } from './state-guard-evidence.js';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { safePath } from '../config/state/state-path.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { verifiedSnapshot } from './state-snapshot.js';
import type { OwnedArea } from './directory-health.js';

function separateSnapshot(active: string, source: string) {
  if (!relative(active, source).startsWith('..') || !relative(source, active).startsWith('..')) throw new VerbRefusal('Snapshot must be outside and separate from the active directory');
}

/** Restore replays only a complete validated snapshot; source records remain intact on interruption. */
export function restoreState(config: FactoryConfig, source?: string, apply = false, areas: OwnedArea[] = [], guardEvidence?: string) {
  if (!source) throw new VerbRefusal('Restore requires --value <snapshot-directory>; preview before --apply');
  const directory = safePath(source), store = coreStore(config);
  separateSnapshot(store.directory, directory);
  const { state: imported, manifest } = verifiedSnapshot(config, directory, areas);
  if (!apply) return { applied: false, source, installation: imported.installation.id, files: manifest.files.map(file => file.path), losses: 'Active consumer acceptance and runtime liveness are cleared; newer local-only facts may be unknown', required: 'Stopped current writers. If active inventory is unavailable, --text <guard-observation.json> must declare a complete current inventory for this installation; snapshot PIDs are historical.' };
  const guards = readGuardEvidence(config, imported.installation.id, guardEvidence);
  const digest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  let current;
  try { current = store.read(); } catch { /* The explicit restore path preserves unreadable originals. */ }
  if (!current?.restoration && current?.migration.some(record => record.source === `restore:${directory}` && record.digest === digest)) return { alreadyRestored: true, source };
  imported.migration = [...imported.migration.slice(1 - persistedLimits.migrationHistoryLimit), { source: `restore:${directory}`, digest, importedAt: new Date().toISOString() }];
  imported.recovery = { status: 'unknown', source: `Restored snapshot ${source}; newer external obligations unknown`, at: null, hold: true };
  imported.configuration.accepted = {};
  if (imported.application) imported.application.latestConsumedRevision = null;
  for (const binding of Object.values(imported.bindings)) binding.status = 'stale';
  const files = manifest.files.filter(file => file.path !== 'state.json');
  imported.restoration = { source: directory, files: files.map(file => file.path) };
  const result = store.restore(imported, guards);
  for (const file of files) {
    const target = safePath(join(store.directory, file.path));
    const original = safePath(join(directory, file.path));
    if (existsSync(target) && !readFileSync(target).equals(readFileSync(original))) throw new VerbRefusal('Restore target contains differing local-only data; preserve both and reconcile explicitly');
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    copyFileSync(original, target);
  }
  store.update((state, save) => { delete state!.restoration; save(state!); }, 'restore');
  return { ...result, source, restoredFiles: files.map(file => file.path), next: 'Observe/register sessions, reconcile external obligations and record explicit OWNER resume; no consumer acceptance or liveness inferred' };
}

export function exportState(config: FactoryConfig, target?: string) {
  if (!target) throw new VerbRefusal('Export requires an explicit external file path');
  const store = coreStore(config);
  copyFileSync(safePath(join(store.directory, 'state.json')), safePath(target), 1);
  return { exported: target };
}
