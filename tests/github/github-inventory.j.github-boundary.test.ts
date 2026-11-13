import { join } from 'node:path';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it } from 'vitest';
import rows from '../../src/github/github-inventory.json' with { type: 'json' };
import { commandCatalog as commands } from '../../src/cli/command-catalog.js';

function bypasses(source: string) {
  const file = ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, { module: string; member: string }>();
  const failures: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) imports.set(element.name.text, { module: statement.moduleSpecifier.text, member: element.propertyName?.text ?? element.name.text });
    if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, { module: statement.moduleSpecifier.text, member: '*' });
  }
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node)) inspectCall(node, imports, failures);
    ts.forEachChild(node, walk);
  };
  walk(file);
  return failures;
}
function inspectCall(node: ts.CallExpression, imports: Map<string, { module: string; member: string }>, failures: string[]) {
  const expression = node.expression;
  const name = ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.expression.getText() : '';
  const binding = imports.get(name);
  const member = ts.isPropertyAccessExpression(expression) ? expression.name.text : binding?.member;
  const process = binding && ['node:child_process', 'child_process'].includes(binding.module);
  // No shell API may be introduced outside the boundary, even through aliases.
  const shell = process && ['exec', 'execSync'].includes(member!);
  const argumentsText = node.arguments.map(argument => argument.getText()).join(' ');
  const gh = /(?:^|[\s'"`/])gh(?:[\s'"`]|$)/.test(argumentsText);
  if (shell || gh && (process || !binding && ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync'].includes(expression.getText()))) failures.push(expression.getText());
  if (name === 'fetch' || expression.getText() === 'globalThis.fetch') failures.push('fetch');
}
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : [];
  });
}
it('routes every production GitHub process/HTTP call through the shared boundary', () => {
  for (const name of sources('src').filter(name => name !== 'src/github/github-native.ts')) {
    expect(bypasses(readFileSync(name, 'utf8')), name).toEqual([]);
  }
  expect(bypasses("import { spawnSync as run } from 'node:child_process'; run('gh', []);")).toEqual(['run']);
  expect(bypasses("import * as cp from 'node:child_process'; cp.execFileSync('gh', []); fetch(url);")).toEqual(['cp.execFileSync', 'fetch']);

  expect(bypasses("import { execSync as run } from 'node:child_process'; run('gh api user');")).toEqual(['run']);
  expect(bypasses("import * as cp from 'child_process'; cp.exec('env gh api user'); cp.spawnSync('sh', ['-c', 'gh api user']);")).toEqual(['cp.exec', 'cp.spawnSync']);
  expect(bypasses("import { execFileSync } from 'child_process'; execFileSync('/usr/bin/gh', []); globalThis.fetch(url);")).toEqual(['execFileSync', 'fetch']);
});
it('requires an exercised concrete transport/cost fixture for every catalog verb and every row', () => {
  expect(new Set(rows.map(row => row.scenario)).size).toBe(rows.length);
  for (const command of commands) expect(rows.some(row => row.verb === command.name), command.name).toBe(true);
  for (const row of rows) {
    const fixture = readFileSync(row.fixture, 'utf8');
    expect(fixture, row.scenario).toContain(row.scenario);
    expect(fixture, row.scenario).toContain('assertBudget(');
    for (const key of ['REST', 'GraphQL', 'coreCost', 'graphqlCost', 'estimatedGraphqlCost', 'secondaryCost', 'writes'] as const) {
      expect(Number.isSafeInteger(row[key]) && row[key] >= 0, row.scenario + ':' + key).toBe(true);
    }
  }
});

it('discovers and rejects bypasses in nested production modules', () => {
  const temp = temporaryDirectory('github-boundary-');
  try {
    mkdirSync(join(temp.path, 'nested'));
    const path = join(temp.path, 'nested', 'publisher.ts');
    writeFileSync(path, "import { execSync } from 'child_process'; execSync('gh api user');");
    expect(sources(temp.path)).toEqual([path]);
    expect(bypasses(readFileSync(path, 'utf8'))).toEqual(['execSync']);
  } finally { temp.remove(); }
});
