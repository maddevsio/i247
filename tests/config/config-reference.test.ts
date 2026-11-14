import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configReference } from '../../src/config/config-reference.ts';
import { runCli } from '../../src/cli/cli.ts';
import * as configFile from '../../src/config/config-file.ts';
import * as tracked from '../../src/config/tracked-config.ts';
import * as store from '../../src/config/operational-store.ts';

const views: string[] = [];
afterEach(() => { vi.restoreAllMocks(); views.splice(0).forEach(path => rmSync(dirname(path), { recursive: true, force: true })); });

function run(...args: string[]) {
  const write = vi.fn();
  runCli(['config', 'reference', ...args], write);
  expect(write).toHaveBeenCalledOnce();
  return String(write.mock.calls[0][0]);
}

it('enumerates the current schema with defaults, descriptions and exact operational metadata', () => {
  const rows = configReference();
  expect(new Set(rows.map(row => row.key)).size).toBe(rows.length);
  const row = (key: string) => rows.find(item => item.key === key);
  expect(row('projects.*.ci.runners')).toMatchObject({ type: 'integer', default: '1', operational: 'yes', description: 'Available CI runner count.' });
  expect(row('projects.*.ci.staleQueuedMinutes')).toMatchObject({ default: '60', operational: 'no' });
  expect(row('projects.*.ci.localCheck')).toMatchObject({ default: '"full"', operational: 'no' });
  expect(row('projects.*.capacity.throttle.providers.*.windows')).toMatchObject({ type: 'array', operational: 'yes' });
  expect(row('projects.*.operational.path')).toMatchObject({ type: 'string' });
  expect(row('projects.*.policy.ciWaitInitialMs')).toMatchObject({ default: '15000' });
  expect(row('roles.*.permissions[]')).toMatchObject({ type: 'string' });
  expect(rows.every(item => item.description && !item.description.includes('\n'))).toBe(true);
});

it('walks unions, arrays, dictionaries and inherited defaults without losing variant keys', () => {
  const schema = z.object({
    required: z.string(),
    nullable: z.string().nullable().optional(),
    dictionary: z.record(z.string(), z.unknown()),
    choice: z.union([z.string(), z.object({ a: z.string() }), z.object({ b: z.boolean() })]).default('plain'),
    defaulted: z.object({ count: z.number().min(1).max(3) }).default({ count: 2 }),
    strings: z.array(z.string().min(1).max(8)).min(1).max(4),
    constant: z.literal(false),
    described: z.string().describe('First line\n second line'),
  });
  const rows = configReference(schema);
  const row = (key: string) => rows.find(item => item.key === key)!;
  expect(row('required')).toMatchObject({ default: '—', description: 'Required configuration field.' });
  expect(row('nullable').type).toBe('string | null');
  expect(row('dictionary.*')).toMatchObject({ type: 'unknown', description: 'Optional configuration field.' });
  expect(row('choice').type).toBe('string | object');
  expect(row('choice.a')).toBeDefined();
  expect(row('choice.b')).toBeDefined();
  expect(row('defaulted.count')).toMatchObject({ default: '2', description: 'Minimum: 1. Maximum: 3.' });
  expect(row('strings').description).toBe('Minimum items: 1. Maximum items: 4.');
  expect(row('strings[]').description).toBe('Minimum length: 1. Maximum length: 8.');
  expect(row('constant').description).toBe('Must equal false.');
  expect(row('described').description).toBe('First line second line');
});

it('renders compact text and Markdown without configuration, store reads, or raw JSON Schema', () => {
  const load = vi.spyOn(configFile, 'loadConfig');
  const read = vi.spyOn(tracked, 'readTrackedConfig');
  const operational = vi.spyOn(store, 'readOperational');
  const text = run('--config', '/unavailable/config.yaml');
  const md = run('--format', 'md');
  expect(run('--format', 'markdown')).toBe(md);
  expect(run('--format', 'brief')).toBe(text);
  expect(text).toContain('Key\tType\tDefault\tOperational\tDescription');
  expect(text).toContain('projects.*.ci.runners\tinteger\t1\tyes\tAvailable CI runner count.');
  expect(md).toContain('| Key | Type | Default | Operational | Description |');
  expect(md).toContain('string \\| object');
  expect(md).toContain('[Example: examples/factory.yaml](https://github.com/maddevsio/i247/blob/main/examples/factory.yaml)');
  for (const output of [text, md]) expect(output).not.toMatch(/\$schema|additionalProperties|"properties"/);
  expect(load).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(operational).not.toHaveBeenCalled();
});

it('writes shared HTML tables with a working example link and compact fields', () => {
  const path = run('--format', 'html').trim();
  views.push(path);
  const html = readFileSync(path, 'utf8');
  expect(html).toContain('<!doctype html>');
  expect(html).toContain('<th>Operational</th>');
  expect(html).toContain('<td>projects.*.ci.runners</td><td>integer</td><td>1</td><td>yes</td>');
  expect(html).toContain('href="https://github.com/maddevsio/i247/blob/main/examples/factory.yaml"');
  expect(html).not.toContain('$schema');
});

it.each([['--format', 'json'], ['--key', 'ci.runners'], ['--value', '3'], ['--role', 'coordinator']])('rejects reference options %j', (...args) => {
  expect(() => run(...args)).toThrow('schema-valid');
});

it('removes committed references, their launchers, and all Markdown links to them', () => {
  expect(existsSync('docs/reference')).toBe(false);
  expect(readFileSync('Makefile', 'utf8')).not.toContain('references');
  expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts).not.toHaveProperty('references');
  expect(JSON.parse(readFileSync('.jscpd-deadcode.json', 'utf8')).deadCode.entry).not.toContain('**/reference-main.ts');
  expect(readdirSync('src').filter(name => name.startsWith('reference-'))).toEqual([]);
  const paths = ['AGENTS.md', 'README.md', ...readdirSync('docs', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.md')).map(name => join('docs', name))];
  for (const path of paths) expect(readFileSync(path, 'utf8'), path).not.toMatch(/\]\([^)]*(?:docs\/reference\/|\breference\/)/);
});
