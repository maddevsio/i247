import { configCommandFlag } from '../config/config-source.js';
import { loadConfig } from '../config/config-file.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import { dirname, resolve } from 'node:path';

/** Separate tracked validation from legacy operational-overlay failures. */
export function inspectConfig(path: string, localOnly = false) {
  let tracked;
  try { tracked = readTrackedConfig(path); }
  catch (error) {
    return { problem: `Tracked configuration is invalid: ${String(error)}`, next: `i247 config check${configCommandFlag(path)}` };
  }
  try {
    return { config: localOnly && tracked.operational?.driver === 'github-variables' ? tracked : loadConfig(path), tracked };
  }
  catch (error) {
    const store = tracked.operational;
    const repair = store?.driver === 'file'
      ? `Inspect ${resolve(dirname(path), store.path)}; repair the YAML mapping and its access.`
      : 'Inspect the effective configuration and any operational store permissions.';
    return { tracked, problem: `Effective configuration is invalid or unavailable: ${String(error)}. ${repair} Then rerun diagnostics.`, next: `i247 diagnostics${configCommandFlag(path)}` };
  }
}
