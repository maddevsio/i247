import { text } from './text.js';

type Schema = { properties?: Record<string, unknown>; oneOf?: Schema[]; anyOf?: Schema[]; allOf?: Schema[] };

function parameterNames(schema: Schema): string[] {
  return [...Object.keys(schema.properties ?? {}), ...(['oneOf', 'anyOf', 'allOf'] as const)
    .flatMap(key => (schema[key] ?? []).flatMap(parameterNames))];
}

export function renderHelp(status: { command: string; schema: unknown; next: string }): string {
  const document = status.schema as { input?: unknown };
  const schema = (document.input ?? status.schema) as Schema;
  const parameters = [...new Set(parameterNames(schema))];
  return text(status.command, { parameters: parameters.join(', '), schema: '--format json for complete operation schemas and required fields' }, status.next);
}
