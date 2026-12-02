import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { configSchema } from '../config/config.js';
import { normalizeWorkflowDurations } from '../config/workflow-durations.js';
import { configReference } from '../config/reference.js';

/** Fragments are overlaid on a valid example, then checked by the production schema. */
export function configExampleErrors(source: string, baseline: unknown): string[] {
  try {
    configSchema.parse(normalizeWorkflowDurations(merge(baseline, parse(source))));
    return [];
  } catch (error) {
    return [String(error)];
  }
}

function merge(base: unknown, patch: unknown): unknown {
  if (!base || !patch || typeof base !== 'object' || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const result = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) result[key] = merge(result[key], value);
  return result;
}

/** A marker names exact schema keys; no default value is maintained in Markdown. */
export function defaultBlock(keys: string): string {
  const rows = configReference();
  return (keys === '*' ? rows.filter(row => row.default !== '—').map(row => row.key) : keys.split(',')).map(key => {
    const row = rows.find(row => row.key === key);
    if (!row || row.default === '—') throw new Error(`No schema default: ${key}`);
    return `- \`${key}\`: \`${row.default}\``;
  }).join('\n');
}

/** Load the shared complete example used as the fragment context. */
export function readExample(path: string): unknown {
  try { return parse(readFileSync(path, 'utf8')); }
  catch (error) { throw new Error(`${path}:1: Invalid config example: ${String(error)}`, { cause: error }); }
}
