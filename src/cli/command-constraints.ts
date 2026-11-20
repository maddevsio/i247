import { configCommandSchema } from './command-config-schema.js';
import { adrCommandSchema } from './command-adr-schema.js';
import { z } from 'zod';

const maximum = String(Number.MAX_SAFE_INTEGER);
const upperPrefixes = [...maximum].flatMap((digit, index) => Number(digit) === 0 ? []
  : [`${maximum.slice(0, index)}[${index === 0 ? 1 : 0}-${Number(digit) - 1}][0-9]{${maximum.length - index - 1}}`]);
/** Decimal strings retain flag spelling and encode the full bound in JSON Schema. */
export const positiveSelector = z.string().regex(new RegExp(`^(?:[1-9][0-9]{0,14}|${upperPrefixes.join('|')}|${maximum})$`), 'must be a positive integer within the safe integer range');

export function constrainCommand(command: string, schema: z.ZodObject) {
  if (command === 'config') return configCommandSchema(schema);
  if (command === 'adr') return adrCommandSchema(schema);
  // Finding text admission belongs to the owner so status updates can omit it.
  if (command === 'finding') return schema;
  const names = requiredAlternatives(command);
  if (!names.length) return schema;
  return z.union(names.map(name => schema.extend({ [name]: (schema.shape[name] as z.ZodType).nonoptional() })));
}

function requiredAlternatives(command: string): string[] {
  switch (command) {
    case 'review':
    case 'decide': return ['notes', 'text'];
    case 'task-new':
    case 'task-update':
    case 'task-decision': return ['input-file', 'text'];
    case 'task-edit': return ['input-file', 'text', 'state', 'priority', 'type', 'parent', 'depends', 'blocks'];
    default: return [];
  }
}
