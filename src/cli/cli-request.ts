import { markdownRequest } from './markdown-input.js';
import { positionalRequest, restorePositionals } from './cli-positionals.js';
import { readFileSync } from 'node:fs';
import { commandSchema } from './command-schema.js';
import { VerbRefusal } from './verb-refusal.js';

type Values = Record<string, string | boolean | undefined>;

export function requestValues(command: string, values: Values, positionals: string[], defaultConfig?: string): Values {
  if (command === 'preflight' && positionals[1] === 'check' && values.input !== undefined) {
    const { input, ...rest } = values;
    return requestValues(command, { ...rest, 'input-file': input }, positionals, defaultConfig);
  }
  const { input, 'input-format': inputFormat, ...flags } = values;
  if (inputFormat !== undefined && (input === undefined || !['json', 'markdown'].includes(String(inputFormat)))) throw new VerbRefusal('--input-format requires --input and json|markdown');
  if (input !== undefined && positionals.length > 1) throw new VerbRefusal('Use flags OR JSON/Markdown input; do not mix positionals');
  const request = positionalRequest(command, input === undefined ? flags : encodedRequest(command, input, flags, inputFormat), positionals);
  if (command === 'ci-dispatch' && !request.ref) throw new VerbRefusal('ci-dispatch requires --ref <branch>');
  const result = commandSchema(command, { ...request, config: request.config ?? defaultConfig }).safeParse(request);
  if (!result.success) throw new VerbRefusal(`${command} requires schema-valid input: ${result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  const parsed = result.data as Values;
  restorePositionals(command, parsed, positionals);
  return parsed;
}

export function validatedRequest(validate: boolean, command: string | undefined, flags: Values, positionals: string[], defaultConfig?: string) {
  if (!validate || !command || ['help', 'github-call'].includes(command) || flags.help || flags.schema) return flags;
  return requestValues(command, flags, positionals, defaultConfig);
}

function encodedRequest(command: string, input: string | boolean, flags: Values, inputFormat: string | boolean | undefined): Values {
  let source: string;
  try { source = readFileSync(input === '-' ? 0 : String(input), 'utf8'); }
  catch { throw new VerbRefusal('Invalid input; supply a readable JSON or Markdown request'); }
  const markdown = inputFormat === 'markdown' || (inputFormat === undefined && /^---(?:\r?\n|$)/.test(source));
  let body: unknown;
  try { body = markdown ? markdownRequest(command, source) : JSON.parse(source); }
  catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal('Invalid JSON input; supply a readable JSON object');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new VerbRefusal('JSON input must be an object');
  if (['role', 'session'].some(key => Object.hasOwn(body, key))) throw new VerbRefusal('Input cannot select trusted role/session; use startup flags');
  if (Object.keys(flags).some(key => !['role', 'session', 'config', 'format', 'quiet'].includes(key))) throw new VerbRefusal('Use flags OR JSON/Markdown input; do not mix request fields');
  if (Object.keys(flags).some(key => Object.hasOwn(body, key))) throw new VerbRefusal('Duplicate input selector');
  return { ...body, ...flags };
}
