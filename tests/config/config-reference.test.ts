import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as files from 'node:fs';
import * as paths from 'node:path';
import { configReference } from '../../src/config/config-reference.ts';
import * as cli from '../../src/cli/cli.ts';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => { vi.restoreAllMocks(); });

function run(...args: string[]) {
  const write = vi.fn();
  cli.runCli(['config', 'reference', ...args], write);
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

it('renders compact text and Markdown without configuration, store reads, or raw JSON Schema', async () => {
  const [configFile, tracked, store] = await Promise.all([
    import('../../src/config/config-file.ts'), import('../../src/config/tracked-config.ts'),
    import('../../src/config/operational-store.ts'),
  ]);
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

it.each([['--format', 'json'], ['--key', 'ci.runners'], ['--value', '3'], ['--role', 'coordinator']])('rejects reference options %j', (...args) => {
  expect(() => run(...args)).toThrow('schema-valid');
});

it('rejects removed HTML reference output through flags and JSON requests', () => {
  const directory = temporaryDirectory('config-reference-format-');
  const file = paths.join(directory.path, 'request.json');
  const write = vi.fn();
  try {
    expect(() => run('--format', 'html')).toThrow('Output format must be');
    files.writeFileSync(file, JSON.stringify({ command: 'reference', format: 'html' }));
    expect(() => cli.runCli(['config', '--input', file], write)).toThrow('schema-valid');
    expect(write).not.toHaveBeenCalled();
  } finally { directory.remove(); }
});

it('removes committed references, their launchers, and all Markdown links to them', () => {
  expect(files.existsSync('docs/reference')).toBe(false);
  expect(files.readFileSync('Makefile', 'utf8')).not.toContain('references');
  expect(JSON.parse(files.readFileSync('package.json', 'utf8')).scripts).not.toHaveProperty('references');
  expect(JSON.parse(files.readFileSync('.jscpd.json', 'utf8')).deadCode.entry).not.toContain('**/reference-main.ts');
  expect(files.readdirSync('src').filter(name => name.startsWith('reference-'))).toEqual([]);
  const documents = ['AGENTS.md', 'README.md', ...files.readdirSync('docs', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.md')).map(name => paths.join('docs', name))];
  for (const path of documents) expect(files.readFileSync(path, 'utf8'), path).not.toMatch(/\]\([^)]*(?:docs\/reference\/|\breference\/)/);
});
