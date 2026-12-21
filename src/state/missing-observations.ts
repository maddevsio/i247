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
type RecordEvidence = { reason?: string; identity?: Identity; relocation?: CoreState['relocation'] };
type PathObservation = RecordEvidence & { path: string; status: 'found' | 'not found' | 'could not verify' | 'not checked' };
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

function describeRecord(state: Partial<CoreState>): RecordEvidence {
  const maintenance = state.relocation ?? state.maintenance ?? state.restoration;
  return { relocation: state.relocation, reason: maintenance ? `Recorded maintenance: ${JSON.stringify(maintenance)}` : undefined };
}

function inspectRecord(selected: Selected, path: string): RecordEvidence {
  const { maxBytes, maxAreaBytes } = selected.config.state;
  try {
    const state = readCoreRecord(path, Math.min(maxBytes, maxAreaBytes));
    if (!state) return { identity: { status: 'could not verify', reason: `Record unavailable at ${path}` } };
    return { identity: identityOf(selected, state.installation, state), ...describeRecord(state) };
  } catch (error) {
    if (!(error instanceof InvalidCoreRecord)) return { identity: { status: 'could not verify' }, reason: String(error) };
    const retained = describeRecord(error.evidence);
    return { ...retained, identity: identityOf(selected, error.identity),
      reason: [String(error), retained.reason].filter(Boolean).join(' · ') };
  }
}

function inspectSnapshot(selected: Selected, directory: string, areas: OwnedArea[]) {
  try {
    const { state } = verifiedSnapshot(selected.config, directory, areas);
    return { identity: identityOf(selected, state.installation, state), ...describeRecord(state) };
  } catch (error) {
    const record = inspectRecord(selected, join(directory, 'state.json'));
    return { ...record, reason: [record.reason, `Snapshot verification failed: ${String(error)}`].filter(Boolean).join(' · ') };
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
  const configPath = selectedConfigSource(config, 'invocation');
  const activePath = join(directory, 'state.json');
  const snapshotPath = `${directory}.snapshot`, originalPath = `${directory}.recovery-original`;
  if (problem) return {
    config: configPath, directory: { path: directory, status: 'could not verify' as const, reason: problem },
    paths: [activePath, snapshotPath, originalPath].map((path): PathObservation => ({ path, status: 'not checked', reason: problem })),
  };
  const selected = { config, root, directory };
  const activeDirectory = inspectDirectory(directory, config.state.maxFiles);
  const active = observe(activePath, () => inspectRecord(selected, activePath));
  const snapshot = observe(snapshotPath, () => inspectSnapshot(selected, snapshotPath, areas));
  const original = observe(originalPath, () => inspectRecord(selected, join(originalPath, 'state.json')));
  const artifacts = activeDirectory.names.filter(name => name !== 'state.json').map(name => {
    const path = join(directory, name);
    return observe(path, () => name.endsWith('.tmp') ? inspectStaged(selected, path) : {});
  });
  return { config: configPath, directory: activeDirectory.observation, paths: [active, snapshot, original, ...artifacts] };
}

function inspectStaged(selected: Selected, path: string) {
  const record = inspectRecord(selected, path);
  return { ...record, reason: ['Interrupted atomic write candidate', record.reason].filter(Boolean).join(' · ') };
}
