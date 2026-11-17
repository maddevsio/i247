import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { FactoryConfig } from './config.js';
import { primaryRoot } from './state/state-path.js';

const sources = new WeakMap<object, { path: string; root: string; id: string }>();

/** File provenance is runtime context, never another desired YAML field or selector. */
export function setConfigSource(config: FactoryConfig, path: string): FactoryConfig {
  const absolute = resolve(path);
  sources.set(config, { path: existsSync(absolute) ? resolve(primaryRoot(dirname(absolute)), basename(absolute)) : absolute, root: config.root, id: config.id });
  return config;
}

export function selectedConfigSource(config: Pick<FactoryConfig, 'id' | 'root'>): string | null {
  const source = sources.get(config);
  if (!source) return null;
  return source.root === config.root && source.id === config.id ? source.path : null;
}

/** Preserve selected-file provenance across real invocation snapshots and overlay validation. */
export function copyConfigSource(source: FactoryConfig, target: FactoryConfig): FactoryConfig {
  const selected = sources.get(source);
  if (selected) sources.set(target, selected);
  return target;
}
