import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseDocument } from 'yaml';
import { readTrackedConfig } from '../config/tracked-config.js';
import { coreStore } from '../config/state/core-store.js';
import { coreStateSchema } from '../config/state/state-schema.js';
import { safePath, stateSibling } from '../config/state/state-path.js';
import { acquireLock } from '../platform/node-lock.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { directoryHealth, type OwnedArea } from './directory-health.js';
import { requireStopped } from '../config/state/state-admission.js';

function prepareRelocation(path: string, target: string) {
  const config = readTrackedConfig(path);
  const source = coreStore(config);
  const changed = structuredClone(config); changed.state.directory = target;
  const destination = coreStore(changed);
  const local = relative(source.directory, destination.directory);
  const reverse = relative(destination.directory, source.directory);
  if (local && (!local.startsWith('..') || !reverse.startsWith('..'))) throw new VerbRefusal('Relocation target must be outside the active managed directory');
  const snapshot = stateSibling(config, 'snapshot');
  return { config, source, changed, destination, snapshot, same: local.length === 0 };
}

function transferState(plan: ReturnType<typeof prepareRelocation>, path: string, areas: OwnedArea[]) {
  const { source, destination, snapshot } = plan;
  if (!existsSync(join(source.directory, 'state.json'))) return;
  const current = source.read();
  if (!current) throw new VerbRefusal('State disappeared; relocation refused before adopting destination data');
  requireStopped(current);
  stateSibling(plan.config, 'snapshot', true);
  if (current.relocation && (current.relocation.to !== destination.directory || current.relocation.config !== resolve(path))) throw new VerbRefusal('Another relocation is pending; resume its exact target/config first');
  if (existsSync(snapshot)) throw new VerbRefusal('Relocation snapshot already exists; preserve it before another relocation');
  const health = directoryHealth(plan.config, areas);
  if (health.violations.length) throw new VerbRefusal('Relocation requires a complete valid inventory');
  source.update((state, save) => {
    state!.relocation = { from: source.directory, to: destination.directory, config: resolve(path) };
    save(state!);
  }, 'relocation');
  if (existsSync(destination.directory) && !existsSync(join(destination.directory, 'state.json')) && readdirSync(destination.directory).length) throw new VerbRefusal('Relocation destination contains unknown data; preserve it and select a dedicated empty directory');
  if (!existsSync(destination.directory)) mkdirSync(destination.directory, { recursive: true, mode: 0o700 });
  for (const file of health.files) {
    const target = safePath(join(destination.directory, file.path));
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    if (existsSync(target) && !readFileSync(target).equals(readFileSync(join(source.directory, file.path)))) throw new VerbRefusal('Relocation target contains differing data; preserve both directories and reconcile explicitly');
    copyFileSync(safePath(join(source.directory, file.path)), target);
  }
  renameSync(safePath(source.directory), snapshot);
}

/** Explicit stopped move; a repeat names the same target to resume after interruption. */
export function relocateState(path: string, target: string, apply: boolean, confirmation?: string, areas: OwnedArea[] = []) {
  const plan = prepareRelocation(path, target);
  if (plan.same) return { applied: false, alreadySelected: true, directory: plan.source.directory };
  if (!apply) return { applied: false, from: plan.source.directory, to: plan.destination.directory, snapshot: plan.snapshot, required: 'Verified stopped writers/guards, no pending external obligations, explicit move confirmation' };
  if (confirmation !== `move:${plan.config.id}`) throw new VerbRefusal(`Relocation requires --text move:${plan.config.id}`);
  const release = acquireLock(`${resolve(path)}.lock`);
  if (!release) throw new VerbRefusal('Configuration writer active; relocation refused');
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    transferState(plan, path, areas);
    const imported = coreStateSchema.parse(JSON.parse(readFileSync(safePath(join(plan.destination.directory, 'state.json')), 'utf8')));
    const provenance = imported.relocation ?? coreStateSchema.parse(JSON.parse(readFileSync(safePath(join(plan.snapshot, 'state.json')), 'utf8'))).relocation;
    if (provenance?.from !== plan.source.directory || provenance.to !== plan.destination.directory || provenance.config !== resolve(path)) throw new VerbRefusal('Relocation provenance mismatch; do not initialize a replacement');
    requireStopped(imported);
    if (imported.relocation) {
      imported.installation.directory = plan.destination.directory;
      delete imported.relocation;
      plan.destination.restore(imported);
    }
    const doc = parseDocument(readFileSync(path, 'utf8'));
    doc.setIn(['state', 'directory'], target);
    writeFileSync(temporary, String(doc), { flag: 'wx', mode: 0o600 });
    readTrackedConfig(temporary);
    renameSync(temporary, path);
    return { applied: true, directory: plan.destination.directory, snapshot: plan.snapshot };
  } finally { rmSync(temporary, { force: true }); release(); }
}
