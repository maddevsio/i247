import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';

const report = z.object({
  diagnostics: z.array(z.object({
    code: z.string(),
    severity: z.string(),
    labels: z.array(z.object({ span: z.object({ line: z.number(), column: z.number() }) })),
  })),
});

function lintStructure(source: string) {
  const directory = mkdtempSync(join(tmpdir(), 'i247-lint-structure-'));
  const file = join(directory, 'probe.ts');
  try {
    writeFileSync(file, source);
    const result = spawnSync('node_modules/.bin/oxlint', ['-c', '.oxlintrc.json', '--format', 'json', file], { encoding: 'utf8' });
    const diagnostics = report.parse(JSON.parse(result.stdout)).diagnostics;
    expect(result.status, result.stderr).toBe(diagnostics.length ? 1 : 0);
    return diagnostics;
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const functionSource = (increments: number, comments = '') => `export function probe(value: number) {\n${comments}${'  value++;\n'.repeat(increments)}  return value;\n}\n`;
const moduleSource = (lines: number) => Array.from({ length: lines }, (_, index) => `export const value${index} = ${index};\n`).join('');

it.each([
  { rule: 'complexity', source: `export function probe(value: number) {\n${'  if (value) value++;\n'.repeat(15)}  return value;\n}\n` },
  { rule: 'max-lines-per-function', source: functionSource(58) },
  { rule: 'max-depth', source: `export function probe(value: number) {\n${'if (value) {\n'.repeat(5)}value++;\n${'}\n'.repeat(5)}return value;\n}\n` },
  { rule: 'max-lines', source: moduleSource(301) },
])('rejects new code beyond $rule with its rule and source location', ({ rule, source }) => {
  const diagnostics = lintStructure(source);
  expect(diagnostics.map(({ code, severity }) => ({ code, severity }))).toEqual([{ code: `eslint(${rule})`, severity: 'error' }]);
  const { line, column } = diagnostics[0].labels[0].span;
  expect(line).toBeGreaterThan(0);
  expect(column).toBeGreaterThan(0);
});

it('permits the exact function and module limits while skipping blank lines and comments', () => {
  const comments = `/*\n${'comment\n'.repeat(400)}*/\n${'\n'.repeat(400)}`;
  const source = functionSource(57, comments) + moduleSource(240);
  expect(lintStructure(source)).toEqual([]);
});

it('permits complexity 15 and depth 4', () => {
  const complexity = `export function probe(value: number) {\n${'  if (value) value++;\n'.repeat(14)}  return value;\n}\n`;
  const depth = `export function probe(value: number) {\n${'if (value) {\n'.repeat(4)}value++;\n${'}\n'.repeat(4)}return value;\n}\n`;
  for (const source of [complexity, depth]) {
    expect(lintStructure(source)).toEqual([]);
  }
});
