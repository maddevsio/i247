import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDocs } from '../../tools/documentation/documentation.ts';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function fixture(source: string, withExamples = true) {
  const root = mkdtempSync(join(tmpdir(), 'i247-docs-')); roots.push(root);
  mkdirSync(join(root, 'docs'));
  for (const file of ['README.md', 'AGENTS.md', 'docs/guide.md']) writeFileSync(join(root, file), source);
  writeFileSync(join(root, 'docs/ignored.txt'), 'ignored');
  if (withExamples) {
    mkdirSync(join(root, 'examples/config'), { recursive: true });
    writeFileSync(join(root, 'examples/ignored.txt'), 'ignored');
  }
  writeFileSync(join(root, 'Makefile'), 'check docs-refresh:\n');
  copyFileSync('i247.bootstrap.yaml', join(root, 'i247.bootstrap.yaml'));
  return root;
}

type Case = { name: string; source: string; expected?: string[]; prefixes?: string[]; absent?: string[]; valid?: boolean };
const cases: Case[] = [
  { name: 'reports file and line for config, command and link drift', source: '\n```yaml config=projects.example\nci: { runners: 0 }\n```\n```sh\ni247 missing\nmake missing\n```\n[bad](missing.md)', expected: ['README.md:6: Unknown i247 verb: missing', 'README.md:9: Broken link: missing.md'], prefixes: ['README.md:2: Invalid config example:'] },
  { name: 'checks complete inline invocations and bash fences while preserving explicit syntax fragments', source: '`i247 task-status --config example.yaml`\n`i247 task-status ... --config example.yaml`\n```bash\ni247 invented\n```', expected: ['README.md:4: Unknown i247 verb: invented'], prefixes: ['README.md:1: task-status: issue:'], absent: ['README.md:2:'] },
  { name: 'reports startup selectors and later chained command failures at their source line', source: '```sh\ni247 --config factory.yaml invented\nmake -C . -f Makefile check # explanatory comment\ni247 help && i247 invented-again\n```', expected: ['README.md:2: Unknown i247 verb: invented', 'README.md:4: Unknown i247 verb: invented-again'], absent: ['README.md:3:'] },
  { name: 'validates reference-style links with file and line diagnostics', source: '[Text][bad]\n[bad]: missing.md\n[collapsed][]\n[Text][undefined]\n[good]\n[good]: AGENTS.md', expected: ['README.md:1: Broken link: missing.md', 'README.md:2: Broken link: missing.md', 'README.md:3: Undefined link reference: collapsed', 'README.md:4: Undefined link reference: undefined'], absent: ['README.md:5:'] },
  { name: 'accepts links, vocabulary references, continued shell commands and complete YAML', source: '[ok](AGENTS.md) [fragment](#heading)\n# Heading\n[web](https://example.org)\n`i247 task-status`\n```sh\ni247 task-status \\\n --issue 2\n```\n```yaml\nt3: { environmentId: example }\n```', valid: true },
  { name: 'accepts existing reference destinations and ignores reference syntax in code examples', source: '# Existing\n[Full][Shared]\n[Shared][]\n[shared]\n[Shared]: AGENTS.md#existing\n`[bad][missing]`\n```md\n[fake][undefined]\n```', valid: true },
];
it.each(cases)('$name', ({ source, expected = [], prefixes = [], absent = [], valid }) => {
  const root = fixture(source);
  writeFileSync(join(root, 'docs/guide.md'), '[source](../README.md)');
  const errors = checkDocs(root, false);
  if (valid) expect(errors).toEqual([]);
  for (const message of expected) expect(errors).toContain(message);
  for (const prefix of prefixes) expect(errors.some(error => error.startsWith(prefix))).toBe(true);
  for (const prefix of absent) expect(errors.some(error => error.startsWith(prefix))).toBe(false);
});
it('checks and refreshes generated blocks and leaves matching files unchanged', () => {
  const root = fixture('<!-- defaults:start ci.runners -->\nstale\n<!-- defaults:end -->');
  expect(checkDocs(root, false)[0]).toContain('README.md:1: Stale defaults');
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('stale');
  expect(checkDocs(root, true)).toEqual([]);
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('`1`');
  expect(checkDocs(root, true)).toEqual([]);
  expect(checkDocs(root, false)).toEqual([]);
});
it('locates malformed baseline YAML before checking fragments and invalid standalone examples', () => {
  const root = fixture('');
  writeFileSync(join(root, 'examples/config/bad.yml'), 'unknown: true');
  expect(checkDocs(root, false).some(error => error.startsWith('examples/config/bad.yml:1:'))).toBe(true);
  writeFileSync(join(root, 'i247.bootstrap.yaml'), '[invalid');
  expect(() => checkDocs(root, false)).toThrow('i247.bootstrap.yaml:1: Invalid config example');
});

it('checks documentation when the optional examples directory is absent', () => {
  expect(checkDocs(fixture('Project guide.', false), false)).toEqual([]);
});
