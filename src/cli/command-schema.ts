import { adrCommandOptions } from './command-adr-schema.js';
import { configCommandOptions } from './command-config-schema.js';
import { ciModeSchema } from '../ci/evidence.js';
import { outputFormats } from './formats.js';
import { verdictSchema } from './command-verdicts.js';
import type { FactoryConfig } from '../config/config.js';
import { constrainCommand, positiveSelector } from './command-constraints.js';
import { commandOutputSchema } from './command-output-schema.js';
import { z } from 'zod';
import { commandRegistrations as metadata } from '../commands/registry.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import { markdownEncoding } from './markdown-input.js';

const booleans = new Set(['quiet', 'wait', 'dry-run', 'retry', 'refresh']);
const integers = new Set(['issue', 'pr', 'row', 'max', 'run']);

const flag = z.boolean();
const text = z.string().min(1);
const issueList = z.string().regex(/^[1-9]\d*(,[1-9]\d*)*$/, 'Use comma-separated positive issue numbers');
const optionalText = text.optional();
const identity = z.string().regex(/\S/, 'trusted identity must be non-empty');
const configCommands = z.enum(['show', 'status', 'set', 'unset', 'apply', 'reference', 'check', 'labels', 'delivery-target']);
const adrCommands = z.enum(['list', 'show', 'new', 'supersede', 'check']);
const optionalAdrId = z.string().regex(/^[0-9]{4}$/).optional();
const formatSchema = z.enum(outputFormats(''));
const configFormatSchema = z.enum(outputFormats('config'));


function fieldSchema(name: string, command: string): z.ZodType {
  if (booleans.has(name)) return flag;
  if (integers.has(name)) return positiveSelector;
  if (name === 'issues') return issueList;
  if (['role', 'session'].includes(name)) return identity;
  if (name === 'verdict' && ['review', 'decide'].includes(command)) return verdictSchema(command, {})!;
  if (name === 'format') return command === 'config' ? configFormatSchema : formatSchema;
  if (name === 'mode') return ciModeSchema;
  return text;
}

function commandShape(entry: typeof metadata[number]) {
  const shape: Record<string, z.ZodType> = {};
  let optional = false;
  for (const token of entry.inputs.split(/\s+/)) {
    if (token.includes('[')) optional = true;
    for (const [, name] of token.matchAll(/--([a-z-]+)/g)) {
      shape[name] = optional ? fieldSchema(name, entry.name).optional() : fieldSchema(name, entry.name);
    }
    if (token.includes(']')) optional = false;
  }
  shape.config = optionalText;
  shape.quiet = flag.optional();
  shape.format = fieldSchema('format', entry.name).optional();
  if (['task-start', 'task-impl', 'review', 'decide', 'task-cleanup'].includes(entry.name)) shape.checkout = optionalText;
  if (entry.name === 'config') shape.command = configCommands;
  if (entry.name === 'adr') {
    shape.command = adrCommands;
    shape.id = optionalAdrId;
    shape['replacement-id'] = optionalAdrId;
  }
  if (entry.name === 'command-help') shape.command = text;
  if (['task-new', 'task-edit', 'finding', 'review', 'decide', 'task-update', 'task-decision'].includes(entry.name)) {
    const file = ['review', 'decide'].includes(entry.name) ? 'notes' : 'input-file';
    shape[file] = optionalText;
    shape.text = optionalText;
  }
  return { ...shape, ...entry.fields };
}

type CommandDefinition = z.ZodObject<Record<string, z.ZodType>>;

const definitions: Record<string, CommandDefinition> = {};
const documentationDefinitions: Record<string, CommandDefinition> = {};
for (const entry of metadata) {
  const shape = commandShape(entry);
  definitions[entry.name] = z.strictObject(shape).describe(entry.description);
  const documented = Object.fromEntries(Object.entries(shape).filter(([name]) => name !== 'role' && name !== 'session'));
  documentationDefinitions[entry.name] = z.strictObject(documented);
}
const adrSchema = z.discriminatedUnion('command', adrCommandOptions(definitions.adr));
const configSchema = z.discriminatedUnion('command', configCommandOptions(definitions.config));
const documentedConfigSchema = z.discriminatedUnion('command', configCommandOptions(documentationDefinitions.config));
const documentationInputs = {
  ...Object.fromEntries(metadata.map(({ name }) => [name, constrainCommand(name, documentationDefinitions[name])])),
  adr: adrSchema,
  config: documentedConfigSchema,
} as Record<string, z.ZodType>;

// Task edits defer state admission to the owner to report the observed current state on omission.
export const commandSchemas = {
  ...Object.fromEntries(metadata.map(({ name }) => [name, constrainCommand(name, definitions[name])])),
  'task-edit': definitions['task-edit'].partial({ state: true }),
  adr: adrSchema,
  config: configSchema,
} as Record<string, z.ZodType>;

const selectedVerdictInputs = new WeakMap<z.ZodObject, { verdict: z.ZodType; input: z.ZodType }>();

function withSelectedVerdict(command: string, definition: z.ZodObject, verdict: z.ZodType) {
  const previous = selectedVerdictInputs.get(definition);
  if (previous?.verdict === verdict) return previous.input;
  const input = constrainCommand(command, definition.extend({ verdict }));
  selectedVerdictInputs.set(definition, { verdict, input });
  return input;
}

export function commandSchema(command: string, selectors: Record<string, unknown> = {}) {
  const schema = commandSchemas[command];
  if (!Object.hasOwn(commandSchemas, command)) throw new VerbRefusal('Unknown command; use i247 help');
  const verdict = verdictSchema(command, selectors);
  const definition = definitions[command];
  return verdict && verdict !== definition.shape.verdict ? withSelectedVerdict(command, definition, verdict) : schema;
}

export function commandFields(command: string) {
  commandSchema(command);
  return definitions[command].shape;
}

/** The output contract permits additive facts, including preserved future metadata. */
export function schemaDocument(command: string, selectors: Record<string, unknown> = {}, factory?: FactoryConfig) {
  if (!Object.hasOwn(documentationDefinitions, command)) throw new VerbRefusal('Unknown command; use i247 help');
  const verdict = verdictSchema(command, selectors, factory);
  const definition = documentationDefinitions[command];
  const input = verdict && verdict !== definition.shape.verdict
    ? withSelectedVerdict(command, definition, verdict)
    : documentationInputs[command];
  return {
    encodings: { json: {}, markdown: markdownEncoding(command) },
    input: z.toJSONSchema(input),
    output: z.toJSONSchema(commandOutputSchema(command)),
  };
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
