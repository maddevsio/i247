import { z } from 'zod';
import { declarativeDurationPaths } from './workflow-durations.js';
import { configSchema } from './config.js';

type Field = {
  type?: string | string[]; description?: string; default?: unknown; operational?: boolean;
  properties?: Record<string, Field>; additionalProperties?: Field | boolean; items?: Field;
  anyOf?: Field[]; oneOf?: Field[]; required?: string[]; enum?: unknown[]; const?: unknown;
  minimum?: number; maximum?: number; minLength?: number; maxLength?: number; minItems?: number; maxItems?: number;
};
type Row = { key: string; type: string; default: string; operational: string; description: string };

/** Enumerate the shipped schema, including dictionary members, array items and union variants. */
export function configReference(schema: z.ZodType = configSchema): Row[] {
  const rows = new Map<string, Row>();
  function visit(field: Field, key: string, inherited: unknown, required: boolean) {
    const value = field.default === undefined ? inherited : field.default;
    if (key && !rows.has(key)) rows.set(key, referenceRow(field, key, value, required));
    for (const [name, child] of Object.entries(field.properties ?? {})) {
      const childDefault = value && typeof value === 'object' ? (value as Record<string, unknown>)[name] : undefined;
      visit(child, key ? `${key}.${name}` : name, childDefault, field.required?.includes(name) === true);
    }
    if (typeof field.additionalProperties === 'object') visit(field.additionalProperties, `${key}.*`, undefined, false);
    if (field.items) visit(field.items, `${key}[]`, undefined, false);
    for (const variant of field.anyOf ?? field.oneOf ?? []) visit(variant, key, value, required);
  }
  visit(z.toJSONSchema(schema, { io: 'input' }) as Field, '', undefined, true);
  for (const field of declarativeDurationPaths()) {
    const legacy = rows.get(field.legacy.replace('.windows.*.', '.windows[].'));
    if (legacy) rows.set(field.key.replace('.windows.*.', '.windows[].'), {
      key: field.key.replace('.windows.*.', '.windows[].'), type: 'duration string', default: '—', operational: 'no',
      description: `Declarative YAML field. Use s, m, h or d. ${legacy.description}`,
    });
  }
  return [...rows.values()].sort((left, right) => left.key.localeCompare(right.key));
}

function referenceRow(field: Field, key: string, value: unknown, required: boolean): Row {
  return { key, type: fieldType(field), default: value === undefined ? '—' : JSON.stringify(value),
    operational: field.operational ? 'yes' : 'no', description: describeField(field, required) };
}

function fieldType(field: Field): string {
  if (Array.isArray(field.type)) return field.type.join(' | ');
  if (field.type) return field.type;
  const variants = field.anyOf ?? field.oneOf;
  return variants ? [...new Set(variants.map(fieldType))].join(' | ') : 'unknown';
}

function describeField(field: Field, required: boolean): string {
  if (field.description) return field.description.replace(/\s+/g, ' ').trim();
  const limits = [['minimum', 'Minimum'], ['maximum', 'Maximum'], ['minLength', 'Minimum length'],
    ['maxLength', 'Maximum length'], ['minItems', 'Minimum items'], ['maxItems', 'Maximum items']] as const;
  const descriptions = limits.filter(([key]) => field[key] !== undefined).map(([key, title]) => `${title}: ${field[key]}.`);
  if (field.enum) descriptions.push(`Allowed: ${field.enum.map(value => JSON.stringify(value)).join(', ')}.`);
  if (field.const !== undefined) descriptions.push(`Must equal ${JSON.stringify(field.const)}.`);
  return descriptions.join(' ') || (required ? 'Required configuration field.' : 'Optional configuration field.');
}

/** Dotted command paths follow the actual schema, including configured dictionaries. */
export function knownConfigPath(key: string): boolean {
  const parts = key.split('.');
  return configReference().some(row => {
    const schema = row.key.split('.');
    return schema.length === parts.length && schema.every((part, index) => part === '*' || part === parts[index]);
  });
}
