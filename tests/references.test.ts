import { afterEach, expect, it } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { writeReferences } from '../src/reference-write.ts';

const scratch: string[] = [];
afterEach(() => { for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true }); });

function sourceFixture() {
  const root = mkdtempSync(join(tmpdir(), 'reference-generation-'));
  scratch.push(root);
  for (const item of ['src', 'examples', '.github', 'package.json']) {
    cpSync(resolve(item), join(root, item), { recursive: true });
  }
  return root;
}

it('publishes source-owned fields, existing operation schemas, workflow and module relationships', () => {
  const root = sourceFixture();
  writeReferences(root);
  const page = (name: string) => readFileSync(join(root, 'docs/reference', `${name}.md`), 'utf8');
  const commands = page('commands');
  expect(commands).toContain('| task-start |');
  expect(commands).toContain('<command> [--role id] --project id [--config path]');
  expect(commands).toContain('## task-decision input');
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
  expect(modules).toContain('[src/reference-main.ts](../../src/reference-main.ts)');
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
  rmSync(join(root, 'src/commands.json'));
  expect(() => writeReferences(root)).toThrow('ENOENT');
  expect(readFileSync(target, 'utf8')).toBe(stable);
  const empty = mkdtempSync(join(tmpdir(), 'reference-empty-'));
  scratch.push(empty);
  expect(() => writeReferences(empty)).toThrow('ENOENT');
  expect(existsSync(join(empty, 'docs/reference'))).toBe(false);
});
