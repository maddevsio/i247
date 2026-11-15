import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps health dead code aligned with the gate for live code, findings and empty scans', () => {
  const directory = mkdtempSync(join(tmpdir(), 'deadcode-gate-'));
  const binary = resolve('node_modules/.bin/jscpd');
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const [, ...args] = scripts.deadcode.split(' ');
  copyFileSync('.jscpd.json', join(directory, '.jscpd.json'));
  const scan = () => spawnSync(binary, args, { cwd: directory, encoding: 'utf8' });
  try {
    expect(scan().status).toBe(1);
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'main.ts' }));
    writeFileSync(join(directory, 'main.ts'), 'export function startup() {\n  const first = Math.max(1, 2);\n  const second = Math.min(first, 3);\n  console.log(first, second, first + second);\n  return first + second;\n}\nconsole.log(startup());\n');
    writeFileSync(join(directory, 'health-main.ts'), "export const entryValue = 1;\n");
    writeFileSync(join(directory, 'probe.test.ts'), "import { entryValue } from './health-main.js';\nconsole.log(entryValue);\n");
    expect(scan().status).toBe(0);
    const [, ...healthArgs] = scripts.health.split(' && ')[0].split(' ');
    const health = () => {
      const result = spawnSync(binary, healthArgs, { cwd: directory, encoding: 'utf8' });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      return JSON.parse(readFileSync(join(directory, 'dist/code-quality/health/jscpd-dashboard.json'), 'utf8'));
    };
    const clean = health();
    expect(clean.deadCode.findings).toBe(0);
    expect(clean.health.dimensions.find((item: { id: string }) => item.id === 'dead-code').value).toBe(0);
    writeFileSync(join(directory, "main.ts"), "import { Gauge, run, spare } from './live.js';\nconsole.log(new Gauge().used(), run());\n");
    writeFileSync(join(directory, "live.ts"), "export function run() { return 1; }\nexport function spare() { return 2; }\nfunction unusedPrivate() { return 3; }\nexport class Gauge {\n  used() { return 4; }\n  stale() { return 5; }\n}\nexport function neverImported() { return 9; }\n");
    writeFileSync(join(directory, "orphan.ts"), "export const orphanValue = 7;\n");
    writeFileSync(join(directory, "probe.test.ts"), "const abandonedTestSymbol = () => 8;\n");
    const failure = scan();
    expect(failure.status).toBe(1);
    expect(failure.stdout).toContain('orphan.ts');
    const report = JSON.parse(readFileSync(join(directory, 'dist/code-quality/deadcode/basta-report.json'), 'utf8'));
    const measured = health();
    expect(measured.deadCode.findings).toBe(report.findings.length);
    expect(measured.health.dimensions.find((item: { id: string }) => item.id === 'dead-code').lines).toBe(report.statistics.deadLines);
    expect(new Set(report.findings.map((finding: { category: string }) => finding.category)))
      .toEqual(new Set(['unused-file', 'unused-export', 'unused-symbol', 'unused-import', 'unused-member']));
    expect(report.findings.some((finding: { path: string }) => finding.path === 'probe.test.ts')).toBe(true);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

// Source strings are written into isolated scans; no probe files enter the authored graph.
const detectors = [
  {
    "name": "rename",
    "a": "export function calculate(INPUT: number, OFFSET: number) {\n  const ADJUSTED = INPUT + OFFSET;\n  const DOUBLED = ADJUSTED * 2;\n  if (DOUBLED > 10) {\n    return Math.max(DOUBLED, INPUT) + OFFSET;\n  }\n  return Math.min(DOUBLED, INPUT) - OFFSET;\n}\n",
    "b": "export function compute(value: number, delta: number) {\n  const sum = value + delta;\n  const result = sum * 2;\n  if (result > 10) {\n    return Math.max(result, value) + delta;\n  }\n  return Math.min(result, value) - delta;\n}\n",
    "options": {
      "ignoreIdentifiers": "consistent"
    },
    "kind": "renamed"
  },
  {
    "name": "literal",
    "a": "export function calculate(INPUT: number, OFFSET: number) {\n  const ADJUSTED = INPUT + OFFSET;\n  const DOUBLED = ADJUSTED * 2;\n  if (DOUBLED > 10) {\n    return Math.max(DOUBLED, INPUT) + OFFSET;\n  }\n  return Math.min(DOUBLED, INPUT) - OFFSET;\n}\n",
    "b": "export function calculate(INPUT: number, OFFSET: number) {\n  const ADJUSTED = INPUT + OFFSET;\n  const DOUBLED = ADJUSTED * 3;\n  if (DOUBLED > 12) {\n    return Math.max(DOUBLED, INPUT) + OFFSET;\n  }\n  return Math.min(DOUBLED, INPUT) - OFFSET;\n}\n",
    "options": {
      "ignoreLiterals": true
    },
    "kind": "renamed"
  },
  {
    "name": "weak",
    "a": "export function calculate(INPUT: number, OFFSET: number) {\n  const ADJUSTED = INPUT + OFFSET;\n  // first unique comment\n  const DOUBLED = ADJUSTED * 2;\n  if (DOUBLED > 10) {\n    return Math.max(DOUBLED, INPUT) + OFFSET;\n  }\n  return Math.min(DOUBLED, INPUT) - OFFSET;\n}\n",
    "b": "export function calculate(INPUT: number, OFFSET: number) {\n  const ADJUSTED = INPUT + OFFSET;\n  /* another different comment */\n  const DOUBLED = ADJUSTED * 2;\n  if (DOUBLED > 10) {\n    return Math.max(DOUBLED, INPUT) + OFFSET;\n  }\n  return Math.min(DOUBLED, INPUT) - OFFSET;\n}\n",
    "options": {
      "mode": "weak"
    },
    "kind": "exact"
  },
  {
    "name": "ast",
    "a": "export function calculate(INPUT: number, OFFSET: number) {\n  const ADJUSTED = INPUT + OFFSET;\n  const DOUBLED = ADJUSTED * 2;\n  if (DOUBLED > 10) {\n    return Math.max(DOUBLED, INPUT) + OFFSET;\n  }\n  return Math.min(DOUBLED, INPUT) - OFFSET;\n}\n",
    "b": "export function compute(value: number, delta: number) {\n  const sum = value + delta;\n  const result = sum * 2;\n  if (result > 10) {\n    return Math.max(result, value) + delta;\n  }\n  return Math.min(result, value) - delta;\n}\n",
    "options": {
      "similarity": 0.85
    },
    "kind": "similar"
  },
  {
    "name": "gap",
    "a": "export function one(item:number, adjustment:number) {\n  const total = item + adjustment;\n  const doubled = total * 2;\n  const clamped = Math.max(doubled, item);\n  const reduced = Math.min(clamped, adjustment);\n  const valid = Number.isFinite(reduced);\n  console.log(valid, reduced, clamped, doubled, total);\n  console.info(item);\n  const sum = item + adjustment;\n  const twice = sum * 2;\n  const ceiling = Math.max(twice, item);\n  const floor = Math.min(ceiling, adjustment);\n  const check = Number.isFinite(floor);\n  console.log(check, floor, ceiling, twice, sum);\n}\n",
    "b": "export function two(item:number, adjustment:number) {\n  const total = item + adjustment;\n  const doubled = total * 2;\n  const clamped = Math.max(doubled, item);\n  const reduced = Math.min(clamped, adjustment);\n  const valid = Number.isFinite(reduced);\n  console.log(valid, reduced, clamped, doubled, total);\n  throw new Error(\"mismatch\");\n  const sum = item + adjustment;\n  const twice = sum * 2;\n  const ceiling = Math.max(twice, item);\n  const floor = Math.min(ceiling, adjustment);\n  const check = Number.isFinite(floor);\n  console.log(check, floor, ceiling, twice, sum);\n}\n",
    "options": {
      "maxGapLines": 3
    },
    "kind": "similar"
  }
] as const;

it.each(detectors)('rejects $name clones independently and with the complete parity gate', ({ name, a, b, options, kind }) => {
  const directory = mkdtempSync(join(tmpdir(), 'clone-parity-'));
  const config = JSON.parse(readFileSync('.jscpd.json', 'utf8'));
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  const [, ...args] = scripts.duplicates.split(' ');
  const scan = () => spawnSync(resolve('node_modules/.bin/jscpd'), args, { cwd: directory, encoding: 'utf8' });
  const configure = (settings: object) => writeFileSync(join(directory, '.jscpd.json'), JSON.stringify({
    ...settings, path: ['.'], output: 'report',
  }));
  try {
    configure(config);
    expect(scan().status).toBe(1);
    writeFileSync(join(directory, 'a.ts'), a);
    writeFileSync(join(directory, 'b.ts'), b);
    expect(scan().status).toBe(1);
    const independent = { ...config };
    for (const key of ['ignoreIdentifiers', 'ignoreLiterals', 'mode', 'similarity', 'maxGapLines']) delete independent[key];
    if (name === 'rename' || name === 'literal' || name === 'ast') {
      configure(independent);
      expect(scan().status).toBe(0);
    }
    configure({ ...independent, ...options });
    expect(scan().status).toBe(1);
    const report = JSON.parse(readFileSync(join(directory, 'dist/code-quality/duplicates/jscpd-report.json'), 'utf8'));
    expect(report.duplicates.some((clone: { kind: string; method?: string }) =>
      clone.kind === kind && (name !== 'gap' || clone.method === 'gap') && (name !== 'ast' || clone.method === 'ast'))).toBe(true);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
