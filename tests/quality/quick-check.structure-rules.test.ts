import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { ESLint } from 'eslint';
import { beforeAll, expect, it } from 'vitest';

const eslint = new ESLint();
const coldTypeScriptProjectTimeoutMs = 90000;
const filePath = 'tests/quality/quick-check.structure-rules.test.ts';
const functionSource = (increments: number, comments = '') => `export function probe(value: number) {\n${comments}${'  value++;\n'.repeat(increments)}  return value;\n}\n`;
const moduleSource = (lines: number) => Array.from({ length: lines }, (_, index) => `export const value${index} = ${index};\n`).join('');

beforeAll(async () => {
  await eslint.lintText('export const ready = true;', { filePath });
}, coldTypeScriptProjectTimeoutMs);

it.each([
  { rule: 'complexity', source: `export function probe(value: number) {\n${'  if (value) value++;\n'.repeat(15)}  return value;\n}\n` },
  { rule: 'max-lines-per-function', source: functionSource(58) },
  { rule: 'max-depth', source: `export function probe(value: number) {\n${'if (value) {\n'.repeat(5)}value++;\n${'}\n'.repeat(5)}return value;\n}\n` },
  { rule: 'max-lines', source: moduleSource(301) },
])('rejects new code beyond $rule with its rule and source location', async ({ rule, source }) => {
  const [result] = await eslint.lintText(source, { filePath });
  expect(result.errorCount).toBe(1);
  expect(result.messages).toEqual([expect.objectContaining({ ruleId: rule, severity: 2, line: asymmetric.any(Number), column: asymmetric.any(Number) })]);
  expect(result.messages[0].line).toBeGreaterThan(0);
  expect(result.messages[0].column).toBeGreaterThan(0);
});

it('permits the exact function and module limits while skipping blank lines and comments', async () => {
  const comments = `/*\n${'comment\n'.repeat(400)}*/\n${'\n'.repeat(400)}`;
  const source = functionSource(57, comments) + moduleSource(240);
  const [result] = await eslint.lintText(source, { filePath });
  expect(result.errorCount).toBe(0);
  expect(result.messages).toEqual([]);
});

it('permits complexity 15 and depth 4', async () => {
  const complexity = `export function probe(value: number) {\n${'  if (value) value++;\n'.repeat(14)}  return value;\n}\n`;
  const depth = `export function probe(value: number) {\n${'if (value) {\n'.repeat(4)}value++;\n${'}\n'.repeat(4)}return value;\n}\n`;
  for (const source of [complexity, depth]) {
    const [result] = await eslint.lintText(source, { filePath });
    expect(result.messages).toEqual([]);
  }
});
