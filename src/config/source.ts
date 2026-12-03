import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { FactoryConfig } from './config.js';
import { primaryRoot } from './state/path.js';

const sources = new WeakMap<object, { invocation: string; installation: string; root: string; id: string }>();

/** File provenance is runtime context, never another desired YAML field or selector. */
export function setConfigSource(config: FactoryConfig, path: string): FactoryConfig {
  const absolute = resolve(path);
  const installation = existsSync(absolute) ? resolve(primaryRoot(dirname(absolute)), basename(absolute)) : absolute;
  sources.set(config, { invocation: absolute, installation, root: config.root, id: config.id });
  return config;
}

export function selectedConfigSource(config: Pick<FactoryConfig, 'id' | 'root'>, location: 'installation' | 'invocation' = 'installation'): string | null {
  const source = sources.get(config);
  if (!source) return null;
  return source.root === config.root && source.id === config.id ? source[location] : null;
}

/** Preserve selected-file provenance across real invocation snapshots and overlay validation. */
export function copyConfigSource(source: FactoryConfig, target: FactoryConfig): FactoryConfig {
  const selected = sources.get(source);
  if (selected) sources.set(target, selected);
  return target;
}

/** Shell selector for a handoff generated in the current invocation directory. */
export function configCommandFlag(path?: string | null, display: 'absolute' | 'as-selected' = 'absolute'): string {
  return path ? ` --config '${(display === 'as-selected' ? path : resolve(path)).replaceAll("'", "'\\''")}'` : '';
}

/** A recovery command must target the file used for the original invocation. */
export function invocationConfigFlag(config: Pick<FactoryConfig, 'id' | 'root'>): string {
  return configCommandFlag(selectedConfigSource(config, 'invocation'));
}
