import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDocs } from '../../src/documentation/documentation.ts';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function fixture(source: string) {
  const root = mkdtempSync(join(tmpdir(), 'i247-docs-')); roots.push(root);
  for (const dir of ['docs', 'examples']) mkdirSync(join(root, dir));
  for (const file of ['README.md', 'AGENTS.md', 'docs/guide.md']) writeFileSync(join(root, file), source);
  writeFileSync(join(root, 'docs/ignored.txt'), 'ignored');
  writeFileSync(join(root, 'examples/ignored.txt'), 'ignored');
  writeFileSync(join(root, 'Makefile'), 'check docs-refresh:\n');
  copyFileSync('examples/factory.yaml', join(root, 'examples/factory.yaml'));
  return root;
}
it('reports file and line for config, command and link drift', () => {
  const root = fixture('\n```yaml config=projects.example\nci: { runners: 0 }\n```\n```sh\ni247 missing\nmake missing\n```\n[bad](missing.md)');
  const errors = checkDocs(root, false);
  expect(errors).toContain('README.md:6: Unknown i247 verb: missing');
  expect(errors).toContain('README.md:9: Broken link: missing.md');
  expect(errors.some(error => error.startsWith('README.md:2: Invalid config example:'))).toBe(true);
  writeFileSync(join(root, 'examples/bad.yml'), 'unknown: true');
  expect(checkDocs(root, false).some(error => error.startsWith('examples/bad.yml:1:'))).toBe(true);
});
it('checks and refreshes generated blocks and leaves matching files unchanged', () => {
  const root = fixture('<!-- defaults:start projects.*.ci.runners -->\nstale\n<!-- defaults:end -->');
  expect(checkDocs(root, false)[0]).toContain('README.md:1: Stale defaults');
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('stale');
  expect(checkDocs(root, true)).toEqual([]);
  expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('`1`');
  expect(checkDocs(root, true)).toEqual([]);
  expect(checkDocs(root, false)).toEqual([]);
});
it('accepts links, vocabulary references, continued shell commands and complete YAML', () => {
  const root = fixture('[ok](AGENTS.md) [fragment](#heading)\n# Heading\n[web](https://example.org)\n`i247 task-status`\n```sh\ni247 task-status --project example \\\n --issue 2\n```\n```yaml\nt3: { environmentId: example }\n```');
  writeFileSync(join(root, 'docs/guide.md'), '[source](../README.md)');
  expect(checkDocs(root, false)).toEqual([]);
});

it('checks complete inline invocations and bash fences while preserving explicit syntax fragments', () => {
  const root = fixture('`i247 task-status --project example`\n`i247 task-status ... --project example`\n```bash\ni247 invented\n```');
  const errors = checkDocs(root, false);
  expect(errors.some(error => error.startsWith('README.md:1:') && error.includes('issue'))).toBe(true);
  expect(errors).toContain('README.md:4: Unknown i247 verb: invented');
  expect(errors.some(error => error.startsWith('README.md:2:'))).toBe(false);
});

it('locates malformed baseline YAML before checking fragments', () => {
  const root = fixture('');
  writeFileSync(join(root, 'examples/factory.yaml'), '[invalid');
  expect(() => checkDocs(root, false)).toThrow('examples/factory.yaml:1: Invalid config example');
});
