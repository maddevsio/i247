import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';
import rows from '../src/github-inventory.json' with { type: 'json' };
import commands from '../src/commands.json' with { type: 'json' };

function bypasses(source: string) {
  const file = ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, string>();
  const failures: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) imports.set(element.name.text, statement.moduleSpecifier.text);
    if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, statement.moduleSpecifier.text);
  }
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node)) inspectCall(node, imports, failures);
    ts.forEachChild(node, walk);
  };
  walk(file);
  return failures;
}
function inspectCall(node: ts.CallExpression, imports: Map<string, string>, failures: string[]) {
  const expression = node.expression;
  const name = ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.expression.getText() : '';
  const module = imports.get(name);
  const gh = node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'gh';
  if (gh && (!module || ['node:child_process', 'child_process'].includes(module))) failures.push(expression.getText());
  if (name === 'fetch') failures.push('fetch');
}
it('routes every production GitHub process/HTTP call through the shared boundary', () => {
  for (const name of readdirSync('src').filter(name => name.endsWith('.ts') && name !== 'github-native.ts')) {
    expect(bypasses(readFileSync(`src/${name}`, 'utf8')), name).toEqual([]);
  }
  expect(bypasses("import { spawnSync as run } from 'node:child_process'; run('gh', []);")).toEqual(['run']);
  expect(bypasses("import * as cp from 'node:child_process'; cp.execFileSync('gh', []); fetch(url);")).toEqual(['cp.execFileSync', 'fetch']);
});
it('requires one inventory transport/cost row for every catalog verb', () => {
  expect(new Set(rows.map(row => row.verb)).size).toBe(rows.length);
  for (const command of commands) {
    const row = rows.find(row => row.verb === command.name);
    expect(row, command.name).toBeDefined();
    expect(row).toHaveProperty('REST'); expect(row).toHaveProperty('GraphQL');
    expect(row).toHaveProperty('coreCost'); expect(row).toHaveProperty('graphqlCost');
  }
});
