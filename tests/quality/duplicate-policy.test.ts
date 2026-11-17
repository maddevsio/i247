import { mkdirSync, writeFileSync, symlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { classifyDuplicates } from '../../src/quality/duplicate-policy.ts';
import { temporaryDirectory } from '../fixtures/temp-directory.ts';

const directories: ReturnType<typeof temporaryDirectory>[] = [];
vi.mock('node:fs', async original => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});
afterEach(() => { vi.restoreAllMocks(); for (const directory of directories.splice(0)) directory.remove(); });

function fixture(first: string, second = first) {
  const directory = temporaryDirectory('duplicate-policy-');
  directories.push(directory);
  for (const name of ['src', 'tests']) mkdirSync(join(directory.path, name));
  writeFileSync(join(directory.path, '.jscpd.json'), JSON.stringify({ path: ['src', 'tests', 'config.ts'] }));
  writeFileSync(join(directory.path, 'src/first.ts'), first);
  writeFileSync(join(directory.path, 'tests/second.ts'), second);
  const match = (name: string, text: string) => ({ name, startLoc: { line: 1, column: 0, position: 0 },
    endLoc: { line: text.split('\n').length, column: text.split('\n').at(-1)!.length, position: text.length } });
  const finding = { firstFile: match('first.ts', first), secondFile: match('second.ts', second), lines: 5 };
  const raw = { duplicates: [finding] };
  return { root: directory.path, raw, finding };
}

it.each([
  "import { a } from './a';",
  "import type { A } from './a';\nimport './side-effect';",
  "import {\n type A,\n a,\n} from './a';\n// between imports\nimport b from './b';",
  "import { ё } from './я';",
])('excludes only two verified static import ranges: %s', text => {
  const sample = fixture(text);
  expect(classifyDuplicates(sample.raw, sample.root)).toMatchObject({ raw: 1, ignored: 1, blocking: 0,
    statistics: { total: { clones: 0, duplicatedLines: 0 } }, findings: [{ index: 0, classification: 'static-imports' }] });
  expect(sample.raw.duplicates).toHaveLength(1);
});

it.each([
  "import { a } from './a';\nfunction run() { return a; }",
  "const a = require('./a');",
  "import a = require('./a');",
  "const a = import('./a');",
  "export { a } from './a';",
  "// import { a } from './a';",
  "import { a from './a';",
  "import { a } from './a';\nfunction broken( {",
])('retains a finding when either side contains other or invalid syntax: %s', text => {
  for (const [first, second] of [[text, "import './valid';"], ["import './valid';", text]]) {
    const sample = fixture(first, second);
    expect(classifyDuplicates(sample.raw, sample.root)).toMatchObject({ raw: 1, ignored: 0, blocking: 1,
      statistics: { total: { clones: 1, duplicatedLines: 5 } } });
  }
});

it('classifies actual matched ranges rather than an import prefix or fragment', () => {
  const text = "import './a';\nfunction run() { return 1; }";
  const sample = fixture(text);
  sample.finding.firstFile.endLoc = { line: 1, column: 13, position: 13 };
  sample.finding.secondFile.endLoc = { line: 1, column: 13, position: 13 };
  expect(classifyDuplicates(sample.raw, sample.root).ignored).toBe(1);
  sample.finding.secondFile.endLoc = { line: 2, column: 8, position: 22 };
  expect(classifyDuplicates(sample.raw, sample.root).blocking).toBe(1);
});

it.each([
  { line: 99, column: 0, position: 1 }, { line: 1, column: 999, position: 999 },
  { line: 1, column: 3, position: 4 }, { line: 1, column: 0, position: 0 },
])('fails closed on invalid or empty range coordinates %j', endLoc => {
  const sample = fixture("import './a';");
  sample.finding.firstFile.endLoc = endLoc;
  expect(classifyDuplicates(sample.raw, sample.root).blocking).toBe(1);
});

it('refuses unknown, ambiguous, escaped and inaccessible sources', () => {
  const sample = fixture("import './a';");
  const classify = (name: string) => {
    sample.finding.firstFile.name = name;
    return classifyDuplicates(sample.raw, sample.root).blocking;
  };
  expect(classify('absent.ts')).toBe(1);
  writeFileSync(join(sample.root, 'tests/first.ts'), "import './a';");
  expect(classify('first.ts')).toBe(1);
  writeFileSync(join(sample.root, 'external.ts'), "import './a';");
  symlinkSync(join(sample.root, 'external.ts'), join(sample.root, 'src/escape.ts'));
  expect(classify('escape.ts')).toBe(1);
  expect(classify('../external.ts')).toBe(1);
  expect(classify('external.ts')).toBe(1);
  expect(classify('src/first.ts')).toBe(0);
  writeFileSync(join(sample.root, 'config.ts'), "import './a';");
  expect(classify('config.ts')).toBe(0);
  expect(classify('external.ts')).toBe(1);
  mkdirSync(join(sample.root, 'src/directory.ts'));
  expect(classify('directory.ts')).toBe(1);
});

it('handles two ranges in one file and retains findings when the verified source cannot be read', () => {
  const sample = fixture("import './a';");
  sample.finding.secondFile.name = 'first.ts';
  expect(classifyDuplicates(sample.raw, sample.root).ignored).toBe(1);
  const read = vi.mocked(readFileSync).getMockImplementation()!;
  vi.mocked(readFileSync).mockImplementation((...args) => {
    if (String(args[0]).endsWith('/src/first.ts')) throw new Error('source unavailable');
    return read(...args);
  });
  expect(classifyDuplicates(sample.raw, sample.root).blocking).toBe(1);
});

it('fails closed on malformed reports or scanner configuration', () => {
  const sample = fixture("import './a';");
  expect(() => classifyDuplicates({}, sample.root)).toThrow();
  sample.finding.lines = -1;
  expect(() => classifyDuplicates(sample.raw, sample.root)).toThrow();
  writeFileSync(join(sample.root, '.jscpd.json'), '{}');
  expect(() => classifyDuplicates({ duplicates: [] }, sample.root)).toThrow();
});
