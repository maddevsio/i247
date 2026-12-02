import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { z } from 'zod';

const packageScriptsSchema = z.object({ scripts: z.object({ deadcode: z.string(), health: z.string() }) });
const cloneFileSchema = z.looseObject({ start: z.int() });
const duplicateReportSchema = z.object({ duplicates: z.array(z.looseObject({
  kind: z.string().optional(), method: z.string().optional(), firstFile: cloneFileSchema, secondFile: cloneFileSchema,
})) });
const deadCodeReportSchema = z.object({
  findings: z.array(z.looseObject({ category: z.string(), path: z.string().optional() })),
  statistics: z.object({ deadLines: z.int() }),
});
const healthDashboardSchema = z.object({
  deadCode: z.object({ findings: z.int() }),
  health: z.object({ dimensions: z.array(z.looseObject({ id: z.string(), value: z.number().optional(), lines: z.int().optional() })) }),
});
const cloneConfigurationSchema = z.record(z.string(), z.unknown());

function readReport<T extends z.ZodType>(path: string, schema: T): z.infer<T> {
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

it('excludes import-only duplicates while the unchanged dead-code gate rejects unused imports, declarations and exports', () => {
  const directory = mkdtempSync(join(tmpdir(), 'import-policy-boundary-'));
  const binary = resolve('node_modules/.bin/jscpd');
  const scanDuplicates = () => spawnSync(binary, ['--config', '.jscpd.json', '--output', 'dist/code-quality/duplicates', '--exit-code', '1', '--fail-on-empty'], { cwd: directory, encoding: 'utf8' });
  const { scripts } = readReport('package.json', packageScriptsSchema);
  const [, ...deadCodeArgs] = scripts.deadcode.split(' ');
  try {
    copyFileSync('.jscpd.json', join(directory, '.jscpd.json'));
    for (const name of ['src', 'tests', 'bin', 'lint-plugins', 'workflows']) mkdirSync(join(directory, name));
    mkdirSync(join(directory, 'scripts/build'), { recursive: true });
    for (const name of ['vitest.config.ts', 'vitest.conformance.config.ts']) writeFileSync(join(directory, name), 'export {};\n');
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module', main: 'src/main.ts' }));
    writeFileSync(join(directory, 'src/main.ts'), "import { spare } from './live.js';\nconst unusedDeclaration = 42;\nconsole.log('started');\n");
    writeFileSync(join(directory, 'src/live.ts'), 'export function spare() { return 1; }\nexport const unusedExport = 2;\n');
    const imports = Array.from({ length: 7 }, (_, index) => `import { spare as unused${index} } from './live.js';`).join('\n');
    const bodies = [
      '\nexport function measure(input: number, offset: number) {\n  const total = input + offset;\n  const doubled = total * 2;\n  const clamped = Math.max(doubled, 10);\n  const reduced = Math.min(clamped, 100);\n  console.log(total, doubled, clamped, reduced);\n  return reduced - input + offset;\n}\n',
      '\nexport async function collect(values: AsyncIterable<string>) {\n  const result: string[] = [];\n  for await (const value of values) {\n    if (value.trim().length) result.push(value.toUpperCase());\n  }\n  result.sort((left, right) => left.localeCompare(right));\n  return result.join(";");\n}\n',
    ];
    for (const [index, name] of ['left.ts', 'right.ts'].entries()) writeFileSync(join(directory, 'src', name), imports + bodies[index]);
    const duplicates = scanDuplicates();
    expect(duplicates.status, duplicates.stdout + duplicates.stderr).toBe(0);
    const measured = readReport(join(directory, 'dist/code-quality/duplicates/jscpd-report.json'), duplicateReportSchema);
    expect(measured.duplicates).toHaveLength(0);
    expect(readFileSync(join(directory, 'src/left.ts'), 'utf8')).toBe(imports + bodies[0]);
    writeFileSync(join(directory, 'src/right.ts'), imports + bodies[0]);
    const repeated = scanDuplicates();
    expect(repeated.status, repeated.stdout + repeated.stderr).toBe(1);
    const clones = readReport(join(directory, 'dist/code-quality/duplicates/jscpd-report.json'), duplicateReportSchema).duplicates;
    expect(clones.length).toBeGreaterThan(0);
    expect(clones.every(clone => clone.firstFile.start >= 8 && clone.secondFile.start >= 8)).toBe(true);
    writeFileSync(join(directory, 'src/right.ts'), imports + bodies[1]);
    const deadCode = spawnSync(resolve('node_modules/.bin/jscpd'), deadCodeArgs, { cwd: directory, encoding: 'utf8' });
    expect(deadCode.status, deadCode.stdout + deadCode.stderr).toBe(1);
    const report = readReport(join(directory, 'dist/code-quality/deadcode/basta-report.json'), deadCodeReportSchema);
    for (const [category, symbol] of [['unused-import', 'spare'], ['unused-symbol', 'unusedDeclaration'], ['unused-export', 'unusedExport']]) {
      expect(report.findings.some(finding => finding.category === category && JSON.stringify(finding).includes(symbol))).toBe(true);
    }
  } finally { rmSync(directory, { recursive: true }); }
});

it('keeps health dead code aligned with the gate for live code, findings and empty scans', () => {
  const directory = mkdtempSync(join(tmpdir(), 'deadcode-gate-'));
  const binary = resolve('node_modules/.bin/jscpd');
  const { scripts } = readReport('package.json', packageScriptsSchema);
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
    const scanner = scripts.health.split(' && ')[0];
    const health = () => {
      const result = spawnSync('sh', ['-c', scanner], { cwd: directory, encoding: 'utf8',
        env: { ...process.env, PATH: [dirname(binary), process.env.PATH].join(delimiter), I247_HEALTH_DIRECTORY: '' } });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      return readReport(join(directory, 'dist/code-quality/health/jscpd-dashboard.json'), healthDashboardSchema);
    };
    const clean = health();
    expect(clean.deadCode.findings).toBe(0);
    expect(clean.health.dimensions.find(item => item.id === 'dead-code')?.value).toBe(0);
    writeFileSync(join(directory, "main.ts"), "import { Gauge, run, spare } from './live.js';\nconsole.log(new Gauge().used(), run());\n");
    writeFileSync(join(directory, "live.ts"), "export function run() { return 1; }\nexport function spare() { return 2; }\nfunction unusedPrivate() { return 3; }\nexport class Gauge {\n  used() { return 4; }\n  stale() { return 5; }\n}\nexport function neverImported() { return 9; }\n");
    writeFileSync(join(directory, "orphan.ts"), "export const orphanValue = 7;\n");
    writeFileSync(join(directory, "probe.test.ts"), "const abandonedTestSymbol = () => 8;\n");
    const failure = scan();
    expect(failure.status).toBe(1);
    expect(failure.stdout).toContain('orphan.ts');
    const report = readReport(join(directory, 'dist/code-quality/deadcode/basta-report.json'), deadCodeReportSchema);
    const measured = health();
    expect(measured.deadCode.findings).toBe(report.findings.length);
    expect(measured.health.dimensions.find(item => item.id === 'dead-code')?.lines).toBe(report.statistics.deadLines);
    expect(new Set(report.findings.map(finding => finding.category)))
      .toEqual(new Set(['unused-file', 'unused-export', 'unused-symbol', 'unused-import', 'unused-member']));
    expect(report.findings.some(finding => finding.path === 'probe.test.ts')).toBe(true);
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
  const config = readReport('.jscpd.json', cloneConfigurationSchema);
  const scan = () => spawnSync(resolve('node_modules/.bin/jscpd'),
    ['--config', '.jscpd.json', '--output', 'dist/code-quality/duplicates', '--exit-code', '1', '--fail-on-empty'], { cwd: directory, encoding: 'utf8' });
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
    const report = readReport(join(directory, 'dist/code-quality/duplicates/jscpd-report.json'), duplicateReportSchema);
    expect(report.duplicates.some(clone =>
      clone.kind === kind && (name !== 'gap' || clone.method === 'gap') && (name !== 'ast' || clone.method === 'ast'))).toBe(true);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
