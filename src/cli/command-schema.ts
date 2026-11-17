import { ciModeSchema } from '../ci/ci-evidence.js';
import { outputFormats } from './cli-formats.js';
import { verdictSchema } from './command-verdicts.js';
import type { FactoryConfig } from '../config/config.js';
import { constrainCommand, positiveSelector } from './command-constraints.js';
import { commandOutputSchema } from './command-output-schema.js';
import { z } from 'zod';
import { commandRegistrations as metadata } from '../commands/registry.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import { markdownEncoding } from './markdown-input.js';

const booleans = new Set(['quiet', 'wait', 'dry-run', 'retry']);
const integers = new Set(['issue', 'pr', 'row', 'max', 'run']);

function fieldSchema(name: string, command: string): z.ZodType {
  if (booleans.has(name)) return z.boolean();
  if (integers.has(name)) return positiveSelector;
  if (['role', 'session'].includes(name)) return z.string().regex(/\S/, 'trusted identity must be non-empty');
  if (name === 'verdict' && ['review', 'decide'].includes(command)) return verdictSchema(command, {})!;
  if (name === 'format') return z.enum(outputFormats(command));
  if (name === 'mode') return ciModeSchema;
  return z.string().min(1);
}

function makeSchema(entry: typeof metadata[number]) {
  const shape: Record<string, z.ZodType> = {};
  let optional = false;
  for (const token of entry.inputs.split(/\s+/)) {
    if (token.includes('[')) optional = true;
    for (const [, name] of token.matchAll(/--([a-z-]+)/g)) {
      shape[name] = optional ? fieldSchema(name, entry.name).optional() : fieldSchema(name, entry.name);
    }
    if (token.includes(']')) optional = false;
  }
  if (shape.project) shape.project = z.string().min(1).optional();
  shape.config = z.string().min(1).optional();
  shape.quiet = z.boolean().optional();
  shape.format = fieldSchema('format', entry.name).optional();
  if (['task-start', 'task-impl', 'review', 'decide', 'task-cleanup'].includes(entry.name)) shape.checkout = z.string().min(1).optional();
  if (entry.name === 'config') shape.command = z.enum(['show', 'status', 'set', 'unset', 'apply', 'reference', 'check', 'labels']);
  if (entry.name === 'adr') {
    shape.command = z.enum(['list', 'show', 'new', 'supersede', 'check']);
    shape.id = z.string().regex(/^[0-9]{4}$/).optional();
    shape['replacement-id'] = z.string().regex(/^[0-9]{4}$/).optional();
  }
  if (entry.name === 'command-help') shape.command = z.string().min(1);
  if (['task-new', 'task-edit', 'finding', 'review', 'decide', 'task-update', 'task-decision'].includes(entry.name)) {
    const file = ['review', 'decide'].includes(entry.name) ? 'notes' : 'input-file';
    shape[file] = z.string().min(1).optional();
    shape.text = z.string().min(1).optional();
  }
  return z.strictObject({ ...shape, ...entry.fields }).describe(entry.description);
}

const definitions = Object.fromEntries(metadata.map(entry => [entry.name, makeSchema(entry)]));
// Task edits defer state admission to the owner to report the observed current state on omission.
export const commandSchemas = Object.fromEntries(metadata.map(entry => [entry.name, entry.name === 'task-edit' ? definitions[entry.name].partial({ state: true }) : constrainCommand(entry.name, definitions[entry.name])]));

export function commandSchema(command: string, selectors: Record<string, unknown> = {}) {
  const schema = commandSchemas[command];
  if (!Object.hasOwn(commandSchemas, command)) throw new VerbRefusal('Unknown command; use i247 help');
  const verdict = verdictSchema(command, selectors);
  return verdict ? constrainCommand(command, definitions[command].extend({ verdict })) : schema;
}

export function commandFields(command: string) {
  commandSchema(command);
  return definitions[command].shape;
}

/** The output contract permits additive facts, including preserved future metadata. */
export function schemaDocument(command: string, selectors: Record<string, unknown> = {}, factory?: FactoryConfig) {
  const shape = Object.fromEntries(Object.entries(commandFields(command)).filter(([key]) => !['role', 'session'].includes(key)));
  const verdict = verdictSchema(command, selectors, factory);
  if (verdict) shape.verdict = verdict;
  return { encodings: { json: {}, markdown: markdownEncoding(command) }, input: z.toJSONSchema(constrainCommand(command, z.strictObject(shape))), output: z.toJSONSchema(commandOutputSchema(command)) };
}

export function schemaFlags(command: string) {
  const shape = commandFields(command);
  return (Object.hasOwn(shape, 'command') ? '<command> ' : '') + Object.entries(shape).filter(([key]) => key !== 'command')
    .map(([key, schema]) => `${schema.isOptional() ? '[' : ''}--${key}${booleanField(schema) ? '' : ' value'}${schema.isOptional() ? ']' : ''}`).join(' ');
}

export function cliOptions(command?: string): Record<string, { type: 'string' | 'boolean' }> {
  const selected = metadata.filter(entry => command === undefined || entry.globalOptions || entry.name === command).map(entry => definitions[entry.name]);
  const names = new Set(['version', 'help', 'schema', 'input', 'input-format', 'default-config', 'all', ...selected.flatMap(schema => Object.keys(schema.shape))]);
  names.delete('command');
  const booleanNames = new Set(selected.flatMap(schema => Object.entries(schema.shape).filter(([, field]) => booleanField(field)).map(([name]) => name)));
  return Object.fromEntries([...names].map(name => [name, { type: booleanNames.has(name) || ['version', 'help', 'schema', 'all'].includes(name) ? 'boolean' : 'string' }]));
}

function booleanField(schema: z.ZodType): boolean {
  return (schema instanceof z.ZodOptional ? schema.unwrap() : schema) instanceof z.ZodBoolean;
}
