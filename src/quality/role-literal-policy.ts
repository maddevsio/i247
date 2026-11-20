import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import ts from 'typescript';

// Read the shipped catalog, never infer role IDs from source variable names.
const catalog = parse(readFileSync(new URL('../../i247.yaml', import.meta.url), 'utf8')) as { roles: Record<string, unknown> };
const roleNames = new Set(Object.keys(catalog.roles));

// These JSON fields are user-facing briefing audiences. The renderer selects them
// through configured topology/capabilities; they never grant execution authority.
const displayFields = new Map([
  ['bootstrap/communication-audiences.json', new Set(['coordination', 'supervision'])],
  ['bootstrap/communication-rules.json', new Set(['appliesTo'])],
]);

function renderedAudience(path: string, node: ts.Node) {
  const property = node.parent;
  if (!ts.isPropertyAssignment(property) || property.initializer !== node) return false;
  const name = property.name;
  return (ts.isStringLiteral(name) || ts.isIdentifier(name)) && displayFields.get(path)?.has(name.text) === true;
}

/** Every literal role ID is forbidden, regardless of how an expression uses it. */
export function roleLiteralErrors(root: string, sources: string[]): string[] {
  return sources.filter(path => /\.(?:[cm]?[jt]sx?|json)$/.test(path) && path !== 'config/config.ts' && !path.startsWith('examples/')).flatMap(path => {
    const scriptKind = /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const file = ts.createSourceFile(path, readFileSync(join(root, 'src', path), 'utf8'), ts.ScriptTarget.Latest, true,
      path.endsWith('.json') ? ts.ScriptKind.JSON : scriptKind);
    const errors: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteralLike(node) && roleNames.has(node.text) && !renderedAudience(path, node)) {
        errors.push(`Role-name literal: src/${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    return errors;
  });
}
