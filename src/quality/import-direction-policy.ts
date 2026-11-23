import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { Visitor } from 'oxc-parser';
import type { Node } from 'oxc-parser';
import { sourceSyntax } from './source-syntax.js';

// Only completed cuts are enforced. Domain adapters compose these layers from above.
const dependencies: Record<string, readonly string[]> = {
  github: ['github', 'platform', 'model'],
  config: ['config', 'github', 'platform', 'model'],
  output: ['output', 'config', 'github', 'platform', 'model'],
};

function literalPath(node: Node | null | undefined) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value.cooked;
  return undefined;
}

/** Static, type-only and literal dynamic dependencies obey the same layer direction. */
export function importDirectionErrors(root: string, sources: string[]): string[] {
  const errors: string[] = [];
  for (const path of sources.filter(path => path.endsWith('.ts') && dependencies[path.split('/')[0]])) {
    const allowed = dependencies[path.split('/')[0]];
    const file = sourceSyntax(path, readFileSync(join(root, 'src', path), 'utf8'));
    const check = (node: Node | null | undefined) => {
      const reference = literalPath(node);
      if (!reference?.startsWith('.')) return;
      const target = normalize(join(dirname(path), reference)).split('/')[0];
      if (!allowed.includes(target)) errors.push(`Import direction: src/${path} -> ${reference}`);
    };
    new Visitor({
      ImportDeclaration: node => check(node.source),
      ExportNamedDeclaration: node => check(node.source),
      ExportAllDeclaration: node => check(node.source),
      ImportExpression: node => check(node.source),
      TSImportType: node => check(node.source),
      CallExpression: node => {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node.arguments[0]);
      },
    }).visit(file);
  }
  return errors;
}
