import { VerbRefusal } from './verb-refusal.js';

type Values = Record<string, string | boolean | undefined>;

export function positionalRequest(command: string, request: Values, positionals: string[]) {
  if (!['command-help', 'adr', 'config', 'handover', 'schedule', 'preflight'].includes(command)) return request;
  const keys = command === 'adr' ? ['command', 'id', 'replacement-id'] : ['command'];
  if (positionals.length > keys.length + 1) throw new VerbRefusal(`${command} requires its declared positionals only; no extra arguments`);
  return { ...request, ...Object.fromEntries(positionals.slice(1).map((value, index) => [keys[index], value])) };
}

export function restorePositionals(command: string, parsed: Values, positionals: string[]) {
  if (!['command-help', 'adr', 'config', 'handover', 'schedule', 'preflight'].includes(command)) return;
  const keys = command === 'adr' ? ['command', 'id', 'replacement-id'] : ['command'];
  positionals.splice(1, positionals.length, ...keys.filter(key => parsed[key] !== undefined).map(key => String(parsed[key])));
  for (const key of keys) delete parsed[key];
}
