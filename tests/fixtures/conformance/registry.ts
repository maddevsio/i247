import { readFileSync, readdirSync } from 'node:fs';
import { z } from 'zod';

const verbs = readdirSync('tests/fixtures/conformance/verbs').filter(name => name.endsWith('.json')).sort().map(name => {
  const item = JSON.parse(readFileSync(`tests/fixtures/conformance/verbs/${name}`, 'utf8')) as {
    group: string; publication: boolean; schema: Parameters<typeof z.fromJSONSchema>[0];
  };
  return { name: name.slice(0, -5), ...item };
});

export const groups: Record<string, string[]> = {};
for (const verb of verbs) (groups[verb.group] ??= []).push(verb.name);
export const publications = verbs.filter(verb => verb.publication).map(verb => verb.name);
export const schemas = Object.fromEntries(verbs.map(verb => [verb.name, verb.schema]));

const recordedValidators = new Map<string, z.ZodType>();
for (const { name, schema } of verbs) recordedValidators.set(name, z.fromJSONSchema(schema));

export function recordedOutputSchema(verb: string): z.ZodType {
  const validator = recordedValidators.get(verb);
  if (!validator) throw new Error(`Missing recorded output schema for ${verb}`);
  return validator;
}
