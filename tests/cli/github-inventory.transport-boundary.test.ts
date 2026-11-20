import { join } from 'node:path';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { Visitor } from 'oxc-parser';
import type { CallExpression } from 'oxc-parser';
import { sourceSyntax } from '../../src/quality/source-syntax.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it } from 'vitest';
import rows from '../../src/github/github-inventory.json' with { type: 'json' };

function bypasses(source: string) {
  const file = sourceSyntax('module.ts', source);
  const imports = new Map<string, { module: string; member: string }>();
  const failures: string[] = [];
  for (const statement of file.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const binding of statement.specifiers) {
      if (binding.type === 'ImportSpecifier') {
        const member = binding.imported.type === 'Identifier' ? binding.imported.name : binding.imported.value;
        imports.set(binding.local.name, { module: statement.source.value, member });
      }
      if (binding.type === 'ImportNamespaceSpecifier') imports.set(binding.local.name, { module: statement.source.value, member: '*' });
    }
  }
  new Visitor({ CallExpression: node => inspectCall(node, source, imports, failures) }).visit(file);
  return failures;
}
function callReference(expression: CallExpression['callee'], source: string) {
  if (expression.type === 'Identifier') return { name: expression.name };
  if (expression.type === 'MemberExpression' && !expression.computed && expression.property.type === 'Identifier') {
    return { name: source.slice(expression.object.start, expression.object.end), property: expression.property.name };
  }
  return { name: '' };
}
function inspectCall(node: CallExpression, source: string, imports: Map<string, { module: string; member: string }>, failures: string[]) {
  const expression = node.callee;
  const expressionText = source.slice(expression.start, expression.end);
  const { name, property } = callReference(expression, source);
  const binding = imports.get(name);
  const member = property ?? binding?.member;
  const process = binding && ['node:child_process', 'child_process'].includes(binding.module);
  // No shell API may be introduced outside the boundary, even through aliases.
  const shell = process && ['exec', 'execSync'].includes(member!);
  const argumentsText = node.arguments.map(argument => source.slice(argument.start, argument.end)).join(' ');
  const gh = /(?:^|[\s'"`/])gh(?:[\s'"`]|$)/.test(argumentsText);
  if (shell || gh && (process || !binding && ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync'].includes(expressionText))) failures.push(expressionText);
  if (name === 'fetch' || expressionText === 'globalThis.fetch') failures.push('fetch');
}
function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    if (path.endsWith('.ts')) return [path];
    return [];
  });
}
it('finds no direct GitHub process or HTTP calls outside the shared transport', () => {
  for (const name of sources('src').filter(name => name !== 'src/github/github-native.ts')) {
    expect(bypasses(readFileSync(name, 'utf8')), name).toEqual([]);
  }
});

it('detects direct GitHub calls through aliased imports, namespaces and fetch', () => {
  expect(bypasses("import { spawnSync as run } from 'node:child_process'; run('gh', []);")).toEqual(['run']);
  expect(bypasses("import * as cp from 'node:child_process'; cp.execFileSync('gh', []); fetch(url);")).toEqual(['cp.execFileSync', 'fetch']);

  expect(bypasses("import { execSync as run } from 'node:child_process'; run('gh api user');")).toEqual(['run']);
  expect(bypasses("import * as cp from 'child_process'; cp.exec('env gh api user'); cp.spawnSync('sh', ['-c', 'gh api user']);")).toEqual(['cp.exec', 'cp.spawnSync']);
  expect(bypasses("import { execFileSync } from 'child_process'; execFileSync('/usr/bin/gh', []); globalThis.fetch(url);")).toEqual(['execFileSync', 'fetch']);
});
it('requires unique inventory scenarios, fixture references and valid budget counts', () => {
  expect(new Set(rows.map(row => row.scenario)).size).toBe(rows.length);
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
