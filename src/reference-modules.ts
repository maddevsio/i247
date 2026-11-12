import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { referencePage } from './reference-format.js';

export function moduleReference(root: string): string {
  const sources = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.ts')).sort().map(name => `src/${name}`);
  const rows = sources.map(source => {
    const ast = ts.createSourceFile(source, readFileSync(join(root, source), 'utf8'), ts.ScriptTarget.Latest);
    const imports = ast.statements.filter(ts.isImportDeclaration).map(node => node.moduleSpecifier.getText(ast));
    return `| [${source}](../../${source}) | ${imports.join(', ')} |`;
  });
  return referencePage(root, 'Implementation import index', sources,
    ['This index records actual module imports. Accepted intent belongs to the [ADR catalog](../adr/README.md).',
      '', '| Module | Imports |', '| --- | --- |', ...rows].join('\n'));
}
