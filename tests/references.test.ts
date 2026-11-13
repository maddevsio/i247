import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writeReferences } from '../src/reference-write.ts';
import { configurationReference } from '../src/reference-config.ts';
import { workflowReference } from '../src/reference-workflow.ts';

const scratch: string[] = [];
afterEach(() => { for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true }); });

function temporaryRoot() {
  const root = mkdtempSync(join(tmpdir(), 'reference-generation-'));
  scratch.push(root);
  return root;
}

function sourceFixture() {
  const root = temporaryRoot();
  const inputs: Record<string, string> = {
    'src/config.ts': 'export const config = {};\n',
    'src/policy.ts': 'export const policy = {};\n',
    'examples/factory.yaml': 'projects:\n  i247: {}\n',
    '.github/workflows/check.yml': 'name: Check\non:\n  workflow_dispatch:\n',
    'package.json': JSON.stringify({ scripts: { check: 'npm run adr && npm test' } }),
  };
  for (const [name, content] of Object.entries(inputs)) {
    const target = join(root, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

it('generates both retained references from the repository without checking committed copies', () => {
  for (const generate of [configurationReference, workflowReference]) {
    expect(generate(resolve('.'))).toMatch(/Source\/content revision/);
  }
});

it('generates configuration fields and workflow from their owning sources', () => {
  const root = sourceFixture();
  writeReferences(root);
  const page = (name: string) => readFileSync(join(root, 'docs/reference', `${name}.md`), 'utf8');
  const configuration = page('configuration');
  const schema = JSON.parse(configuration.match(/```json\n([\s\S]*?)\n```/)![1]);
  expect(schema.properties.version.const).toBe(1);
  expect(schema.required).toContain('projects');
  expect(configuration).toContain('"ciWaitInitialMs": 15000');
  expect(configuration).toContain('  i247:');
  expect(page('workflow')).toContain('"check": "npm run adr');
  expect(page('workflow')).toContain('workflow_dispatch:');
  expect(configuration).toMatch(/Source\/content revision \(SHA-256\): `[a-f0-9]{64}`/);
  writeReferences(root);
  expect(page('configuration')).toBe(configuration);
}, 30000);

it('regenerates changed source evidence and leaves existing references intact on incomplete inputs', () => {
  const root = sourceFixture();
  const target = join(root, 'docs/reference/workflow.md');
  writeReferences(root);
  const before = readFileSync(target, 'utf8');
  writeFileSync(join(root, '.github/workflows/check.yml'), 'name: Revised workflow\n');
  writeReferences(root);
  expect(readFileSync(target, 'utf8')).not.toBe(before);
  expect(readFileSync(target, 'utf8')).toContain('name: Revised workflow');
  const stable = readFileSync(target, 'utf8');
  rmSync(join(root, 'src/config.ts'));
  expect(() => writeReferences(root)).toThrow('ENOENT');
  expect(readFileSync(target, 'utf8')).toBe(stable);
  const empty = mkdtempSync(join(tmpdir(), 'reference-empty-'));
  scratch.push(empty);
  expect(() => writeReferences(empty)).toThrow('ENOENT');
  expect(existsSync(join(empty, 'docs/reference'))).toBe(false);
});
