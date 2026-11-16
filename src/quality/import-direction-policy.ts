import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';

// Only completed cuts are enforced. Domain adapters compose these layers from above.
const dependencies: Record<string, readonly string[]> = {
  github: ['github', 'platform', 'model'],
  config: ['config', 'github', 'platform', 'model'],
  output: ['output', 'config', 'github', 'platform', 'model'],
};

function moduleReference(node: ts.StringLiteralLike): boolean {
  const parent = node.parent;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return parent.moduleSpecifier === node;
  if (ts.isCallExpression(parent)) return parent.arguments[0] === node
    && (parent.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(parent.expression) && parent.expression.text === 'require');
  return ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent);
}

/** Static, type-only and literal dynamic dependencies obey the same layer direction. */
export function importDirectionErrors(root: string, sources: string[]): string[] {
  const errors: string[] = [];
  for (const path of sources.filter(path => path.endsWith('.ts') && dependencies[path.split('/')[0]])) {
    const allowed = dependencies[path.split('/')[0]];
    const file = ts.createSourceFile(path, readFileSync(join(root, 'src', path), 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteralLike(node) && moduleReference(node) && node.text.startsWith('.')) {
        const target = normalize(join(dirname(path), node.text)).split('/')[0];
        if (!allowed.includes(target)) errors.push(`Import direction: src/${path} -> ${node.text}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return errors;
}
