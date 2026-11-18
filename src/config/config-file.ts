import { copyConfigSource } from './config-source.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { statSync, watch } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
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
  const config = readEffectiveConfig(path);
  snapshots.getStore()?.set(key, copyConfigSource(config, structuredClone(config)));
  return config;
}

/** A long-lived consumer rereads outside the initiating invocation snapshot. */
function readEffectiveConfig(path: string, onOperationalFile?: (path: string | null) => void): FactoryConfig {
  const config = readTrackedConfig(path);
  if (config.operational?.driver !== 'file') onOperationalFile?.(null);
  if (!config.operational) return config;
  return applyOperational(config, config.id, store.readOperational(config, config.id, path, onOperationalFile));
}

/** Watch the containing entry so an atomic rename keeps the watch attached. */
function watchFile(path: string, changed: () => void, failed: () => void) {
  let entry = path;
  while (!statSync(dirname(entry), { throwIfNoEntry: false })?.isDirectory()) entry = dirname(entry);
  const name = basename(entry);
  const watcher = watch(dirname(entry), { persistent: false }, (_, filename) => {
    if (filename === null || filename === name) changed();
  });
  watcher.once('error', () => {
    watcher.close();
    failed();
  });
  return watcher;
}

/** Reread only at the consumer's boundary. File events never mutate its active config. */
export function watchConfigChanges(path: string, wake: () => void) {
  const yaml = resolve(path);
  let dirty = true;
  const changed = () => { dirty = true; wake(); };
  const watchYaml = () => watchFile(yaml, changed, () => { yamlWatcher = undefined; changed(); });
  let yamlWatcher: ReturnType<typeof watchFile> | undefined = watchYaml();
  let storeWatcher: ReturnType<typeof watchFile> | undefined;
  return {
    get dirty() { return dirty; },
    read() {
      dirty = false;
      yamlWatcher ??= watchYaml();
      return readEffectiveConfig(yaml, file => {
        const next = file ? watchFile(file, changed, () => { storeWatcher = undefined; changed(); }) : undefined;
        storeWatcher?.close();
        storeWatcher = next;
      });
    },
    close() {
      storeWatcher?.close();
      yamlWatcher?.close();
    },
  };
}
