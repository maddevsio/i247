import { copyConfigSource } from './config-source.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolve } from 'node:path';
import { readTrackedConfig } from './tracked-config.js';
import type { FactoryConfig } from './config.js';
import { applyOperational } from './operational-values.js';
import * as store from './operational-store.js';

const snapshots = new AsyncLocalStorage<Map<string, FactoryConfig>>();

/** Keep capacity preparation and admission on the same invocation's policy. */
export function withConfigSnapshot<T>(operation: () => T): T {
  return snapshots.run(new Map(), operation);
}

/** Every runtime consumer receives freshly validated effective policy. */
export function loadConfig(path: string): FactoryConfig {
  const key = resolve(path);
  const cached = snapshots.getStore()?.get(key);
  if (cached) return copyConfigSource(cached, structuredClone(cached));
  let config = readTrackedConfig(path);
  if (config.operational) config = applyOperational(config, config.id, store.readOperational(config, config.id, path));
  snapshots.getStore()?.set(key, copyConfigSource(config, structuredClone(config)));
  return config;
}
