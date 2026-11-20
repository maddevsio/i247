import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { Visitor } from 'oxc-parser';
import { sourceSyntax } from './source-syntax.js';

// Read the shipped catalog, never infer role IDs from source variable names.
const catalog = parse(readFileSync(new URL('../../i247.yaml', import.meta.url), 'utf8')) as { roles: Record<string, unknown> };
const roleNames = new Set(Object.keys(catalog.roles));

// These JSON fields are user-facing briefing audiences. The renderer selects them
// through configured topology/capabilities; they never grant execution authority.
const displayFields = new Map([
  ['bootstrap/communication-audiences.json', new Set(['coordination', 'supervision'])],
  ['bootstrap/communication-rules.json', new Set(['appliesTo'])],
]);

function literalErrors(path: string, source: string): string[] {
  const json = path.endsWith('.json');
  if (json) JSON.parse(source);
  // Parse validated JSON as an expression to retain key and value locations.
  const text = json ? `(${source})` : source;
  const file = sourceSyntax(json ? `${path}.js` : path, text);
  const audienceFields = displayFields.get(path);
  const allowedOffsets = new Set<number>();
  const errors: string[] = [];
  const check = (value: string | null | undefined, start: number) => {
    if (!value || !roleNames.has(value) || allowedOffsets.has(start)) return;
    const line = text.slice(0, start).split(/\r\n|[\n\r\u2028\u2029]/).length;
    errors.push(`Role-name literal: src/${path}:${line}`);
  };

  new Visitor({
    Property: node => {
      if (node.key.type === 'Literal' && typeof node.key.value === 'string' && audienceFields?.has(node.key.value)) {
        allowedOffsets.add(node.value.start);
      }
    },
    Literal: node => {
      if (typeof node.value === 'string') check(node.value, node.start);
    },
    TemplateLiteral: node => {
      if (node.expressions.length === 0) check(node.quasis[0]?.value.cooked, node.start);
    },
  }).visit(file);
  return errors;
}

/** Every literal role ID is forbidden, regardless of how an expression uses it. */
export function roleLiteralErrors(root: string, sources: string[]): string[] {
  return sources.filter(path => /\.(?:[cm]?[jt]sx?|json)$/.test(path) && path !== 'config/config.ts' && !path.startsWith('examples/'))
    .flatMap(path => literalErrors(path, readFileSync(join(root, 'src', path), 'utf8')));
}
