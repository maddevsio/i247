import { constants, lstatSync, readdirSync, type Stats } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { selectedConfigSource } from '../config/source.js';
import { configuredPin } from '../config/state/bindings.js';
import { InvalidCoreRecord, readCoreRecord } from '../config/state/core-record.js';
import { primaryRoot, safePath, stateLocation } from '../config/state/path.js';
import type { CoreState } from '../config/state/schema.js';
import { normalizeSession } from '../model/session.js';
import type { OwnedArea } from './directory-health.js';
import { verifiedSnapshot } from './snapshot.js';

type Identity = { status: 'matches' | 'conflicts' | 'could not verify'; reason?: string };
type PathObservation = { path: string; status: 'found' | 'not found' | 'could not verify' | 'not checked'; reason?: string; identity?: Identity };
type Selected = { config: FactoryConfig; root: string; directory: string };

function observe(path: string, inspect: (info: Stats) => Partial<PathObservation>): PathObservation {
  try {
    const info = lstatSync(safePath(path), { throwIfNoEntry: false });
    return info ? { path, status: 'found', ...inspect(info) } : { path, status: 'not found' };
  } catch (error) { return { path, status: 'could not verify', reason: String(error) }; }
}

function identityOf(selected: Selected, saved: Partial<CoreState['installation']>, state?: CoreState): Identity {
  const { config, root, directory } = selected;
  const expected = { project: config.id, root, directory, config: selectedConfigSource(config) };
  const fields = Object.entries(expected) as [keyof typeof expected, string | null][];
  const conflicts = fields.filter(([key, value]) => value && saved[key] && saved[key] !== value)
    .map(([key, value]) => `${key} mismatch (saved ${saved[key]}; selected ${value})`);
  const bindingConflicts = Object.entries(state?.bindings ?? {}).flatMap(([key, record]) => {
    const pin = configuredPin(config, key);
    const session = normalizeSession(record);
    return pin && (session.backend !== 't3' || session.sessionId !== pin)
      ? [`binding ${key} mismatch (saved ${session.backend} ${session.sessionId}; selected t3 ${pin})`] : [];
  });
  if (conflicts.length || bindingConflicts.length) return { status: 'conflicts', reason: [...conflicts, ...bindingConflicts].join('; ') };
  if (!state || fields.some(([key, value]) => !value || !saved[key])) return { status: 'could not verify', reason: 'Installation identity is incomplete' };
  return { status: 'matches' };
}

function describeRecord(selected: Selected, state: CoreState): Pick<PathObservation, 'identity' | 'reason'> {
  const identity = identityOf(selected, state.installation, state);
  const maintenance = state.relocation ?? state.maintenance ?? state.restoration;
  return { identity, reason: maintenance ? `Recorded maintenance: ${JSON.stringify(maintenance)}` : undefined };
}

function inspectRecord(selected: Selected, path: string): Pick<PathObservation, 'identity' | 'reason'> {
  const { maxBytes, maxAreaBytes } = selected.config.state;
  try {
    const state = readCoreRecord(path, Math.min(maxBytes, maxAreaBytes));
    if (!state) return { identity: { status: 'could not verify', reason: `Record unavailable at ${path}` } };
    return describeRecord(selected, state);
  } catch (error) {
    const identity = error instanceof InvalidCoreRecord ? identityOf(selected, error.identity) : { status: 'could not verify' as const };
    return { identity, reason: String(error) };
  }
}

function inspectSnapshot(selected: Selected, directory: string, areas: OwnedArea[]) {
  try {
    return describeRecord(selected, verifiedSnapshot(selected.config, directory, areas).state);
  } catch (error) {
    const { identity, reason } = inspectRecord(selected, join(directory, 'state.json'));
    return { identity, reason: [reason, `Snapshot verification failed: ${String(error)}`].filter(Boolean).join(' · ') };
  }
}

function inspectDirectory(path: string, limit: number) {
  let names: string[] = [];
  const observation = observe(path, info => {
    if (!info.isDirectory()) return { reason: 'Expected a directory' };
    names = readdirSync(path).sort().slice(0, limit + 1);
    if (names.length > limit) return { reason: 'Directory entry budget reached; inventory incomplete' };
    if (info.mode & (constants.S_IRWXG | constants.S_IRWXO)) return { reason: 'Managed directory is not private (0700 required)' };
    return { reason: names.length ? 'contains entries' : 'empty' };
  });
  return { observation, names: names.slice(0, limit) };
}

function selectDirectory(config: FactoryConfig) {
  let root = resolve(config.root);
  try {
    root = primaryRoot(root);
    return { ...stateLocation(config), problem: undefined };
  } catch (error) { return { root, directory: resolve(root, config.state.directory), problem: String(error) }; }
}

/** Observe only the selected directory, its direct entries and the two owned recovery paths. */
export function observeMissingState(config: FactoryConfig, areas: OwnedArea[]) {
  const { root, directory, problem } = selectDirectory(config);
  const selected = { config, root, directory };
  const activePath = join(directory, 'state.json');
  const activeDirectory = problem
    ? { observation: { path: directory, status: 'could not verify' as const, reason: problem }, names: [] }
    : inspectDirectory(directory, config.state.maxFiles);
  const active = problem ? { path: activePath, status: 'not checked' as const, reason: problem }
    : observe(activePath, () => inspectRecord(selected, activePath));
  const snapshotPath = `${directory}.snapshot`, originalPath = `${directory}.recovery-original`;
  const snapshot = observe(snapshotPath, () => inspectSnapshot(selected, snapshotPath, areas));
  const original = observe(originalPath, () => inspectRecord(selected, join(originalPath, 'state.json')));
  const artifacts = activeDirectory.names.filter(name => name !== 'state.json').map(name => {
    const path = join(directory, name);
    return observe(path, () => name.endsWith('.tmp') ? inspectStaged(selected, path) : {});
  });
  return { config: selectedConfigSource(config, 'invocation'), directory: activeDirectory.observation, paths: [active, snapshot, original, ...artifacts] };
}

function inspectStaged(selected: Selected, path: string) {
  const { identity, reason } = inspectRecord(selected, path);
  return { identity, reason: ['Interrupted atomic write candidate', reason].filter(Boolean).join(' · ') };
}
