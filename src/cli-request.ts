import { readFileSync } from 'node:fs';
import { commandSchema } from './command-schema.js';
import { VerbRefusal } from './verb-refusal.js';

type Values = Record<string, string | boolean | undefined>;

export function requestValues(command: string, values: Values, positionals: string[], defaultConfig?: string): Values {
  const { input, ...flags } = values;
  let request = input === undefined ? flags : jsonRequest(input, flags);
  if (command === 'command-help' && positionals.length > 2) throw new VerbRefusal('command-help requires one command; no extra arguments');
  if (command === 'command-help' && positionals[1]) request = { ...request, command: positionals[1] };
  const result = commandSchema(command, { ...request, config: request.config ?? defaultConfig }).safeParse(request);
  if (!result.success) throw new VerbRefusal(`${command} requires schema-valid input: ${result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  const parsed = result.data as Values;
  if (command === 'command-help') { positionals.splice(1, positionals.length, String(parsed.command)); delete parsed.command; }
  return parsed;
}

export function validatedRequest(validate: boolean, command: string | undefined, flags: Values, positionals: string[], defaultConfig?: string) {
  if (!validate || !command || ['help', 'github-call'].includes(command) || flags.help || flags.schema) return flags;
  return requestValues(command, flags, positionals, defaultConfig);
}

function jsonRequest(input: string | boolean, flags: Values): Values {
  let body: unknown;
  try { body = JSON.parse(readFileSync(input === '-' ? 0 : String(input), 'utf8')); }
  catch { throw new VerbRefusal('Invalid JSON input; supply a readable JSON object'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new VerbRefusal('JSON input must be an object');
  if (['role', 'session'].some(key => Object.hasOwn(body, key))) throw new VerbRefusal('JSON cannot select trusted role/session; use startup flags');
  if (Object.keys(flags).some(key => !['role', 'session', 'project', 'config', 'format'].includes(key))) throw new VerbRefusal('Use flags OR JSON input; do not mix request fields');
  if (Object.keys(flags).some(key => Object.hasOwn(body, key))) throw new VerbRefusal('Duplicate input selector');
  return { ...body, ...flags };
}
