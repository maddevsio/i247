import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

type Problem = { path: string; problem: string; expected: string; example: unknown };
type Field = { type?: string; description?: string; default?: unknown; const?: unknown; enum?: unknown[]; examples?: unknown[];
  properties?: Record<string, Field>; additionalProperties?: Field | boolean; items?: Field;
  anyOf?: Field[]; oneOf?: Field[]; minimum?: number; minLength?: number };

/** Shared text and structured diagnostics for configuration loading and checking. */
export class ConfigValidationError extends VerbRefusal {
  constructor(readonly problems: Problem[]) {
    super(problems.map(row => `${row.path}: ${row.problem}; expected: ${row.expected}; example: ${JSON.stringify(row.example)}`).join('; '));
  }
}

export function configProblem(path: string, problem: string, expected: string, example: unknown): never {
  throw new ConfigValidationError([{ path, problem, expected, example }]);
}

function selectedField(field: Field, input: unknown): Field {
  const variants = field.anyOf ?? field.oneOf ?? [];
  return variants.find(variant => Object.entries(variant.properties ?? {}).some(([key, child]) =>
    child.const !== undefined && child.const === (input as Record<string, unknown> | undefined)?.[key])) ?? field;
}

function fieldAt(field: Field, path: PropertyKey[], input: unknown): Field {
  for (const part of path) {
    field = selectedField(field, input);
    const next = typeof part === 'number' ? field.items : field.properties?.[String(part)] ?? field.additionalProperties;
    if (!next || typeof next !== 'object') return field;
    field = next;
    input = (input as Record<PropertyKey, unknown> | undefined)?.[part];
  }
  return selectedField(field, input);
}

function example(field: Field): unknown {
  if (field.examples) return field.examples[0];
  if (field.default !== undefined) return field.default;
  if (field.const !== undefined) return field.const;
  if (field.enum) return field.enum[0];
  const variant = (field.anyOf ?? field.oneOf)?.[0];
  if (variant) return example(variant);
  return exampleForType(field);
}

function exampleForType(field: Field): unknown {
  switch (field.type) {
    case 'number': case 'integer': return Math.max(1, field.minimum ?? 1);
    case 'boolean': return true;
    case 'array': return [example(field.items!)];
    case 'object': return Object.fromEntries(Object.entries(field.properties ?? {}).map(([key, child]) => [key, example(child)]));
    case undefined:
    default: return 'example';
  }
}

/** Derive schema expectations from the same schema used for validation. */
export function schemaConfigError(error: z.ZodError, schema: z.ZodType, input?: unknown): ConfigValidationError {
  const root = z.toJSONSchema(schema, { io: 'input' }) as Field;
  return new ConfigValidationError(error.issues.flatMap(issue => {
    const field = fieldAt(root, issue.path, input);
    const paths = issue.code === 'unrecognized_keys' ? issue.keys.map(key => [...issue.path, key]) : [issue.path];
    return paths.map(parts => ({
      path: parts.reduce<string>((path, part) => typeof part === 'number' ? `${path}[${part}]` : `${path ? `${path}.` : ''}${String(part)}`, '') || '$',
      problem: issue.message,
      expected: issue.code === 'unrecognized_keys' ? `Only configured keys: ${Object.keys(field.properties!).join(', ')}` : field.description ?? issue.message,
      example: issue.code === 'unrecognized_keys' ? example(field) : example(fieldAt(root, parts, input)),
    }));
  }));
}
