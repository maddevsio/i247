import { InvalidCoreRecord, preserveRecoveryEvidence, readCoreRecord } from './core-record.js';
import { selectedConfigSource } from '../source.js';
import { requireStopped, requireStoppedWriters } from './admission.js';
import { constants, chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FactoryConfig } from '../config.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { acquireLock } from '../../platform/node-lock.js';
import { coreStateSchema, type CoreState } from './schema.js';
import { safePath, stateLocation, stateSibling } from './path.js';

type StoreConfig = Pick<FactoryConfig, 'id' | 'root' | 'state'>;
type Environment = ReturnType<typeof environment>;
type Save = (state: CoreState) => void;

function environment(config: StoreConfig) {
  const location = stateLocation(config);
  return { config, selected: selectedConfigSource(config), ...location, path: join(location.directory, 'state.json') };
}

function selectedSourceMatches(state: CoreState, env: Environment) {
  return !env.selected || !state.installation.config || env.selected === state.installation.config;
}

function validateIdentity(state: CoreState, env: Environment) {
  if (!selectedSourceMatches(state, env)) throw new VerbRefusal('Selected configuration belongs to another installation store; choose a dedicated state.directory instead of sharing defaults across configs');
  if (state.installation.root !== env.root || state.installation.project !== env.config.id || state.installation.directory !== env.directory) throw new VerbRefusal('State installation/path mismatch; use explicit stopped state relocation, never initialize an empty replacement');
}

function readRawCore(env: Environment) {
  return readCoreRecord(env.path, Math.min(env.config.state.maxAreaBytes, env.config.state.maxBytes));
}

function recoveryRecord(env: Environment): { current?: CoreState; evidence: Partial<CoreState>; identity?: Partial<CoreState['installation']> } {
  try { const current = readRawCore(env); return { current, evidence: current ?? {}, identity: current?.installation }; }
  catch (error) {
    if (!(error instanceof InvalidCoreRecord)) throw error;
    const identity = error.identity;
    validateKnownIdentity(identity, env);
    const evidence = error.evidence;
    if (evidence.maintenance || evidence.relocation || evidence.restoration) throw new VerbRefusal('Invalid state has pending maintenance; preserve originals and repair its recorded operation before recovery');
    return { evidence, identity };
  }
}

function validateKnownIdentity(identity: Partial<CoreState['installation']>, env: Environment) {
  const expected = { project: env.config.id, root: env.root, directory: env.directory };
  if (Object.entries(expected).some(([key, value]) => identity[key as keyof typeof expected] !== undefined && identity[key as keyof typeof expected] !== value)) throw new VerbRefusal('Foreign active state identity; recovery refused');
  if (identity.config && env.selected && identity.config !== env.selected) throw new VerbRefusal('Foreign active state identity; recovery refused');
}

function stagedWrites(env: Environment) {
  if (!existsSync(env.directory)) return [];
  const names = readdirSync(env.directory).filter(name => name !== 'writer.lock');
  if (names.length > env.config.state.maxFiles) throw new VerbRefusal('Managed directory entry budget exceeded; inspect before recovery');
  return names.filter(name => name.endsWith('.tmp'));
}

function readCore(env: Environment) {
  if (stagedWrites(env).length) throw new VerbRefusal('Interrupted atomic write present; STOP and pending changes unknown. Preserve originals and restore an inspected snapshot explicitly');
  const current = readRawCore(env);
  if (!current && [`.snapshot`, `.recovery-original`].some(suffix => existsSync(`${env.directory}${suffix}`))) throw new VerbRefusal('Active installation state missing but recovery data exists; resume relocation or explicitly restore/import before starting work');
  if (current) validateIdentity(current, env);
  return current;
}

function locked<T>(env: Environment, operation: (save: Save) => T): T {
  stateLocation(env.config, true);
  safePath(env.directory);
  mkdirSync(env.directory, { recursive: true, mode: 0o700 });
  if (lstatSync(env.directory).mode & (constants.S_IRWXG | constants.S_IRWXO)) throw new VerbRefusal('Managed directory must be private (0700); inspect the selected dedicated directory before correcting permissions');
  const release = acquireLock(join(env.directory, 'writer.lock'));
  if (!release) throw new VerbRefusal('Managed state writer active or unknown; retry after its owner finishes');
  const temporary = join(env.directory, `${randomUUID()}.tmp`);
  let admitted = true;
  const save: Save = state => {
    if (!admitted) throw new VerbRefusal('State writer admission ended; acquire a new serialized writer before saving');
    const validated = coreStateSchema.parse(state);
    if (!validated.installation.config) validated.installation.config = env.selected;
    validateIdentity(validated, env);
    const contents = JSON.stringify(validated) + '\n';
    if (Buffer.byteLength(contents) > Math.min(env.config.state.maxAreaBytes, env.config.state.maxBytes)) throw new VerbRefusal('Core state area byte budget exceeded; reconcile bounded records before writing');
    safePath(env.path);
    writeFileSync(temporary, contents, { mode: (constants.S_IRUSR | constants.S_IWUSR), flag: 'wx' });
    renameSync(temporary, env.path);
  };
  try { return operation(save); }
  finally { admitted = false; rmSync(temporary, { force: true }); release(); }
}

function preserveRecoveryOriginals(env: Environment, resuming: boolean, staged: string[]) {
  const directory = stateSibling(env.config, 'recovery-original', true);
  const names = [...(!resuming && existsSync(env.path) ? ['state.json'] : []), ...staged];
  if (!names.length) return existsSync(directory) ? directory : null;
  const sizes = names.map(name => {
    const info = lstatSync(safePath(join(env.directory, name)));
    if (!info.isFile() || info.size > env.config.state.maxAreaBytes) throw new VerbRefusal('Recovery original has invalid type or exceeds byte budget; preserve it manually before retry');
    return info.size;
  });
  if (sizes.reduce((sum, size) => sum + size, 0) > env.config.state.maxBytes) throw new VerbRefusal('Recovery originals exceed bounded snapshot budget; preserve/export before retry');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(directory).mode & (constants.S_IRWXG | constants.S_IRWXO)) throw new VerbRefusal('Recovery originals must be private');
  if (readdirSync(directory).some(name => !names.includes(name) && name !== 'copy.pending' && !(resuming && name === 'state.json'))) throw new VerbRefusal('Prior recovery originals exist; preserve/export before another recovery');
  for (const name of names) {
    const source = safePath(join(env.directory, name)), target = safePath(join(directory, name));
    if (existsSync(target)) {
      if (!readFileSync(source).equals(readFileSync(target))) throw new VerbRefusal('Recovery original differs; preserve both versions before retry');
      continue;
    }
    const temporary = safePath(join(directory, 'copy.pending'));
    copyFileSync(source, temporary); chmodSync(temporary, (constants.S_IRUSR | constants.S_IWUSR)); renameSync(temporary, target);
  }
  return directory;
}

function validateRecoveryIdentity(current: CoreState, imported: CoreState, env: Environment) {
  if (current.maintenance) throw new VerbRefusal('Reset maintenance pending; resume the exact reset before recovery');
  if (current.installation.id !== imported.installation.id) throw new VerbRefusal('Foreign installation snapshot; active identity differs');
  if (!selectedSourceMatches(current, env)) throw new VerbRefusal('Foreign selected configuration; restore refused');
  if (current.installation.project !== env.config.id || current.installation.root !== env.root) throw new VerbRefusal('Foreign active state; restore refused');
  if (current.installation.directory !== env.directory && current.relocation?.to !== env.directory) throw new VerbRefusal('Foreign active state directory; restore refused');
}

function validateRecoveryBoundary(current: CoreState, imported: CoreState, env: Environment) {
  validateRecoveryIdentity(current, imported, env);
  const relocation = current.relocation?.to === env.directory;
  const restoring = current.restoration?.source === imported.restoration?.source && current.restoration !== undefined;
  if (!relocation && !restoring && current.lifecycle !== 'uninitialized') throw new VerbRefusal('Valid active state exists; reconcile obligations before restore');
  if (restoring) requireStoppedWriters(current);
  else requireStopped(current);
}

function restoreCore(env: Environment, imported: CoreState, guards?: CoreState['guards']) {
  validateIdentity(imported, env);
  return locked(env, save => {
    const { current, evidence, identity } = recoveryRecord(env);
    if (!current && identity?.id && identity.id !== imported.installation.id) throw new VerbRefusal('Foreign installation snapshot; known active identity differs');
    if (current) validateRecoveryBoundary(current, imported, env);
    if (Object.keys(evidence.guards ?? {}).length) requireStoppedWriters({ guards: evidence.guards! });
    else requireStoppedWriters({ guards: guards ?? {} });
    if (guards) requireStoppedWriters({ guards });
    preserveRecoveryEvidence(imported, evidence);
    imported.guards = { ...imported.guards, ...guards, ...evidence.guards };
    if (imported.restoration) for (const binding of Object.values(imported.bindings)) binding.status = 'stale';
    const staged = stagedWrites(env);
    const original = preserveRecoveryOriginals(env, current?.restoration !== undefined, staged);
    save(imported);
    for (const name of staged) rmSync(safePath(join(env.directory, name)));
    return { restored: 'core', original };

  });
}

function emptyCore(env: Environment): CoreState {
  return { schemaVersion: 1, lifecycle: 'initialized', installation: { id: randomUUID(), project: env.config.id, root: env.root, directory: env.directory, config: env.selected },
      recovery: { status: 'unknown', source: 'Explicit initialization cannot reconstruct external obligations', at: null, hold: true },
      configuration: { desired: null, accepted: {} }, bindings: {}, stop: null, pending: [], handovers: {}, migration: [], guards: {} };
}

/** Loss-acknowledged source import preserves originals and requires observed stopped guards. */
function recoverCore(env: Environment, guards: CoreState['guards'], source: string) {
  requireStoppedWriters({ guards });
  return locked(env, save => {
    const { current: previous, evidence, identity } = recoveryRecord(env);
    if (Object.keys(evidence.guards ?? {}).length) requireStoppedWriters({ guards: evidence.guards! });
    const staged = stagedWrites(env);
    if (previous) validateSourceRecovery(previous, source, staged, env);
    const original = preserveRecoveryOriginals(env, previous?.restoration?.source === source, staged);
    const state = previous ?? emptyCore(env);
    if (!previous && identity?.id) state.installation.id = identity.id;
    preserveRecoveryEvidence(state, evidence);
    state.restoration = { source, files: [] };
    state.guards = { ...state.guards, ...guards, ...evidence.guards };
    requireStoppedWriters(state);
    state.recovery = { status: 'unknown', source: 'Explicit source import acknowledges lost/unknown local-only data; originals retained', at: null, hold: true };
    state.configuration.accepted = {};
    if (state.application) state.application.latestConsumedRevision = null;
    save(state);
    for (const name of staged) rmSync(safePath(join(env.directory, name)));
    return { original, loss: 'Unrecoverable STOP, pending records, handovers and adoption remain unknown; explicit sources supply only observed facts' };
  });
}

function validateSourceRecovery(previous: CoreState, source: string, staged: string[], env: Environment) {
  validateIdentity(previous, env);
  if (!staged.length && previous.restoration?.source !== source) throw new VerbRefusal('Readable active state exists; merge observed sources without regeneration');
  if (previous.maintenance || previous.relocation || previous.restoration && previous.restoration.source !== source) throw new VerbRefusal('Recovery cannot bypass pending maintenance; resume the recorded operation');
}

function initializeCore(env: Environment) {
  return locked(env, save => {
    const previous = readCore(env);
    if (previous) {
      if (previous.maintenance || previous.relocation || previous.restoration) throw new VerbRefusal('Initialization cannot bypass pending maintenance; resume the recorded operation');
      const initialized = previous.lifecycle === 'uninitialized';
      if (initialized) { previous.lifecycle = 'initialized'; save(previous); }
      return { state: previous, initialized };
    }
    if (readdirSync(env.directory).some(name => name !== 'writer.lock')) throw new VerbRefusal('Uninitialized directory contains local-only or unknown data; preserve it and restore/import explicitly');
    const state = emptyCore(env);
    state.ownerProfiles = { required: true };
    save(state);
    return { state, initialized: true, loss: 'Prior local-only data, STOP, obligations and bindings unknown; restore a snapshot or explicitly import observed sources. No consumption or ownership inferred.' };
  });
}

/** One atomic core record and one writer lock; absent/corrupt never means initialized. */
export function coreStore(config: StoreConfig) {
  const env = environment(config);
  return {
    directory: env.directory,
    read: () => readCore(env),
    update<T>(operation: (state: CoreState | undefined, save: Save) => T, resumeMaintenance?: 'reset' | 'relocation' | 'restore'): T {
      return locked(env, save => {
        const current = readCore(env);
        if (current?.maintenance && resumeMaintenance !== 'reset') throw new VerbRefusal('Installation maintenance pending; resume the exact reset');
        if (current?.relocation && resumeMaintenance !== 'relocation') throw new VerbRefusal('Installation relocation pending; resume its exact target/config');
        if (current?.restoration && resumeMaintenance !== 'restore') throw new VerbRefusal('Installation restore pending; resume its recorded snapshot or observed-source import');
        return operation(current, save);
      });
    },
    recover: (guards: CoreState['guards'], source: string) => recoverCore(env, guards, source),
    restore: (imported: CoreState, guards?: CoreState['guards']) => restoreCore(env, imported, guards),
    initialize: () => initializeCore(env),
  };
}
