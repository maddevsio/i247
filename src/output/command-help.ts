import { text } from './text.js';
export function renderHelp(status: { command: string; schema: unknown; next: string }): string {
  const document = status.schema as { input?: unknown };
  const schema = (document.input ?? status.schema) as { properties: Record<string, unknown>; oneOf?: { properties: Record<string, unknown> }[] };
  const parameters = [...new Set((schema.oneOf ?? [schema]).flatMap(s => Object.keys(s.properties)))];
  return text(status.command, { parameters: parameters.join(', '), schema: '--format json for complete operation schemas and required fields' }, status.next);
}
