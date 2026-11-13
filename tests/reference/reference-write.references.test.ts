import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writeReferences } from '../../src/reference/reference-write.ts';
import { commandReference } from '../../src/reference/reference-commands.ts';
import { configurationReference } from '../../src/reference/reference-config.ts';
import { workflowReference } from '../../src/reference/reference-workflow.ts';
import { moduleReference } from '../../src/reference/reference-modules.ts';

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
    'src/commands/commands.json': '{}',
    'src/cli/command-catalog.ts': 'export const commandCatalog = [];\n',
    'src/cli/command-schema.ts': 'schema source',
    'src/cli/command-output-schema.ts': 'output schema source',
    'src/cli/markdown-input.ts': 'markdown encoding source',
    'src/github/github-update-input.ts': 'export const input = {};\n',
    'src/config/config.ts': 'export const config = {};\n',
    'src/config/policy.ts': 'export const policy = {};\n',
    'src/reference/reference-main.ts': "import { writeReferences } from './reference-write.js';\nwriteReferences('.');\n",
    'src/reference/reference-write.ts': 'export function writeReferences(root: string) {}\n',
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

it('keeps committed references equal to fresh generation from the read-only repository', () => {
  const root = resolve('.');
  const output = temporaryRoot();
  const pages = { commands: commandReference, configuration: configurationReference,
    workflow: workflowReference, implementation: moduleReference };
  for (const [name, generate] of Object.entries(pages)) {
    const target = join(output, `${name}.md`);
    writeFileSync(target, generate(root));
    expect(readFileSync(target, 'utf8')).toBe(readFileSync(join(root, 'docs/reference', `${name}.md`), 'utf8'));
  }
});

it('publishes source-owned fields, existing operation schemas, workflow and module relationships', () => {
  const root = sourceFixture();
  writeReferences(root);
  const page = (name: string) => readFileSync(join(root, 'docs/reference', `${name}.md`), 'utf8');
  const commands = page('commands');
  expect(commands).toContain('| task-start |');
  expect(commands).toContain('--project value');
  expect(commands).toContain('## task-decision schema');
  expect(commands).toContain('Write only the body in NOTES');
  const configuration = page('configuration');
  const schema = JSON.parse(configuration.match(/```json\n([\s\S]*?)\n```/)![1]);
  expect(schema.properties.version.const).toBe(1);
  expect(schema.required).toContain('projects');
  expect(configuration).toContain('"ciWaitInitialMs": 15000');
  expect(configuration).toContain('  i247:');
  expect(page('workflow')).toContain('"check": "npm run adr');
  expect(page('workflow')).toContain('workflow_dispatch:');
  const modules = page('implementation');
  expect(modules).toContain('[src/reference/reference-main.ts](../../src/reference/reference-main.ts)');
  expect(modules).toContain("'./reference-write.js'");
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
  writeFileSync(join(root, 'src/standalone.ts'), 'export const example = 7;\n');
  writeReferences(root);
  expect(readFileSync(target, 'utf8')).not.toBe(before);
  expect(readFileSync(target, 'utf8')).toContain('name: Revised workflow');
  expect(readFileSync(join(root, 'docs/reference/implementation.md'), 'utf8')).toContain('src/standalone.ts');
  const stable = readFileSync(target, 'utf8');
  rmSync(join(root, 'src/commands/commands.json'));
  expect(() => writeReferences(root)).toThrow('ENOENT');
  expect(readFileSync(target, 'utf8')).toBe(stable);
  const empty = mkdtempSync(join(tmpdir(), 'reference-empty-'));
  scratch.push(empty);
  expect(() => writeReferences(empty)).toThrow('ENOENT');
  expect(existsSync(join(empty, 'docs/reference'))).toBe(false);
});
