import { lstatSync, readdirSync, readFileSync, type Stats } from 'node:fs';
import { join, relative } from 'node:path';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { safePath, stateLocation } from '../config/state/state-path.js';

/** Entity owners supply their actual schema and expiry decision to the shared store. */
export type OwnedArea = { name: string; validate: (input: unknown) => boolean; disposable: (input: unknown, now: number) => boolean };
type Entry = { path: string; bytes: number; kind: string; eligible: boolean; area: string };

function inspectOwned(path: string, area: OwnedArea, now: number) {
  try {
    const record: unknown = JSON.parse(readFileSync(safePath(path), 'utf8'));
    if (!area.validate(record)) return { kind: 'malformed', eligible: false };
    return { kind: area.name, eligible: area.disposable(record, now) };
  } catch { return { kind: 'malformed', eligible: false }; }
}

function inspectFile(config: FactoryConfig, path: string, local: string, info: Stats, area: OwnedArea | undefined, now: number, snapshot: boolean, withinBudget: boolean, violations: string[]): Entry {
  const metadataName = local === 'state.json' ? 'core' : snapshot && local === 'snapshot.json' ? 'snapshot-manifest' : undefined;
  const metadata = metadataName !== undefined;
  const entry = { path: local, bytes: info.size, kind: metadataName ?? 'unknown', eligible: false, area: area?.name ?? (metadataName ?? 'unknown') };
  if (!info.isFile()) entry.kind = info.isSymbolicLink() ? 'symlink' : 'invalid-type';
  else if (area && withinBudget && info.size <= config.state.maxAreaBytes) Object.assign(entry, inspectOwned(path, area, now));
  else if (area) { entry.kind = 'oversized'; violations.push(`Owned file exceeds area byte budget: ${local}; schema unobserved`); }
  if (metadata || area) if (info.mode & 0o077) violations.push(`Owned data is not private: ${local}`);
  if (['unknown', 'malformed', 'invalid-type', 'symlink'].includes(entry.kind)) violations.push(`${entry.kind}: ${local}`);
  return entry;
}

/** Snapshot recovery and active checks use the same bounded, symlink-safe inventory. */
export function directoryInventory(config: FactoryConfig, directory: string, areas: OwnedArea[] = [], now = Date.now(), snapshot = false) {
  safePath(directory);
  const files: Entry[] = [], violations: string[] = [];
  const bytes: Record<string, number> = {};
  let complete = true, entries = 0;
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      if (entries >= config.state.maxFiles + (snapshot ? 1 : 0)) { complete = false; return; }
      entries++;
      const path = join(current, name), local = relative(directory, path), info = lstatSync(path);
      const area = areas.find(area => local.startsWith(`${area.name}/`));
      if (info.isDirectory()) {
        if (local === 'writer.lock' && !snapshot) { violations.push('Writer active or unknown'); continue; }
        if (!areas.some(area => area.name === local || area.name.startsWith(local + '/')) && !area) violations.push(`Unknown directory: ${local}`);
        if (area && info.mode & 0o077) violations.push(`Owned directory is not private: ${local}`);
        walk(path);
      } else {
        const observedBytes = Object.values(bytes).reduce((total, value) => total + value, 0);
        const withinBudget = observedBytes + info.size <= config.state.maxBytes + (snapshot ? config.state.maxAreaBytes : 0) && (bytes[area?.name ?? 'unknown'] ?? 0) + info.size <= config.state.maxAreaBytes;
        const file = inspectFile(config, path, local, info, area, now, snapshot, withinBudget, violations);
        files.push(file); bytes[file.area] = (bytes[file.area] ?? 0) + file.bytes;
      }
    }
  };
  const info = lstatSync(directory, { throwIfNoEntry: false });
  if (info?.isDirectory()) {
    if (info.mode & 0o077) violations.push('Managed directory is not private (0700 required)');
    walk(directory);
  } else if (info) violations.push('Managed path is not a directory');
  const totalBytes = Object.values(bytes).reduce((total, value) => total + value, 0);
  if (!complete) violations.push('Directory entry budget reached; inventory incomplete');
  if (totalBytes > config.state.maxBytes + (snapshot ? config.state.maxAreaBytes : 0)) violations.push('Total byte budget exceeded');
  for (const [area, size] of Object.entries(bytes)) if (size > config.state.maxAreaBytes) violations.push(`Area byte budget exceeded: ${area}`);
  return { directory, complete, entries, count: files.length, totalBytes, bytes, files, violations };
}

export function directoryHealth(config: FactoryConfig, areas: OwnedArea[] = [], now = Date.now()) {
  const store = coreStore(config);
  const inventory = directoryInventory(config, store.directory, areas, now);
  let initialized = false, parsed = false;
  try { stateLocation(config, true); }
  catch (error) { inventory.violations.push(String(error)); }
  try { const state = store.read(); parsed = Boolean(state); initialized = state?.lifecycle === 'initialized'; }
  catch (error) { inventory.violations.push(String(error)); }
  if (!parsed) inventory.violations.push('State absent or invalid; local-only records and operational facts unknown. Restore snapshot or explicitly import sources.');
  return { ...inventory, present: inventory.files.some(file => file.path === 'state.json'), initialized, valid: inventory.violations.length === 0 };
}
