import { schemaConfigError } from './config-diagnostics.js';
import { z } from 'zod';
import { parse } from 'yaml';
import { configSchema, type FactoryConfig } from './config.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type Field = { operational?: boolean; properties?: Record<string, Field>; additionalProperties?: Field };

/** Operational eligibility comes from schema metadata, including dictionary members. */
export function operationalValues(config: FactoryConfig, project: string) {
  if (!Object.hasOwn(config.projects, project)) throw new VerbRefusal(`Unknown project: ${project}`);
  const schema = z.toJSONSchema(configSchema, { io: 'input' }) as Field;
  const result: Record<string, unknown> = {};
  function visit(field: Field, value: unknown, path: string) {
    if (field.operational) { result[path] = value; return; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const object = value as Record<string, unknown>;
    for (const key of new Set([...Object.keys(field.properties ?? {}), ...Object.keys(object)])) {
      const child = object[key];
      const next = field.properties?.[key] ?? field.additionalProperties;
      if (next) visit(next, child, path ? `${path}.${key}` : key);
    }
  }
  visit(schema.properties!.projects.additionalProperties as Field, config.projects[project], '');
  return result;
}

export function applyOperational(config: FactoryConfig, project: string, values: Record<string, unknown>) {
  const allowed = operationalValues(config, project);
  const changed = structuredClone(config);
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(allowed, key)) throw new VerbRefusal(`Not an operational key: ${key}`);
    const parts = key.split('.');
    let target = changed.projects[project] as unknown as Record<string, unknown>;
    for (const part of parts.slice(0, -1)) target = target[part] as Record<string, unknown>;
    target[parts.at(-1)!] = value;
  }
  const parsed = configSchema.safeParse(changed);
  if (!parsed.success) throw schemaConfigError(parsed.error, configSchema, changed);
  return parsed.data;
}

/** YAML input errors are refusals, without parser excerpts or subprocess data. */
export function parseOperationalValue(source: string): unknown {
  try { return parse(source); }
  catch { throw new VerbRefusal('Invalid operational value: expected YAML or JSON'); }
}
