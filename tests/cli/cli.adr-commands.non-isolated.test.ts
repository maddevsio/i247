import { assertBudget } from '../fixtures/github-budget.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { matchedAdrs } from '../../src/adr/adr-project.js';
import * as adrWriter from '../../src/adr/adr-write.js';
import { validateAdrCatalog } from '../../src/adr/adr-catalog.js';
import { adrDirectory, adrRecord, saveAdr } from '../fixtures/adr-fixtures.js';
import { configuration } from '../fixtures/config-fixture.js';
import { runAdrCli } from '../../src/adr/adr-cli.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';
import { z } from 'zod';
import { adrSchema } from '../../src/adr/adr-schema.js';

const createdAdrSchema = z.object({ id: adrSchema.shape.id, title: z.string() });
const listedAdrsSchema = z.array(z.object({ ...createdAdrSchema.shape, status: adrSchema.shape.status }));

function fixture() {
  const root = adrDirectory();
  fs.writeFileSync(join(root, 'template.md'), fs.readFileSync('docs/adr/template.md', 'utf8'));
  const config = configuration();
  config.root = root;
  config.context = {};
  config.decisions = '.';
  fs.writeFileSync(join(root, 'config.yaml'), stringify(config));
  validateAdrCatalog(root);
  const call = (...args: string[]) => {
    let output = '';
    runSynchronousCli(['adr', '--config', join(root, 'config.yaml'), ...args], value => { output += value; });
    return output;
  };
  return { root, config, call };
}

it('creates from the project template, lists, shows, supersedes and checks after restart', () => {
  const { root, call } = fixture();
  expect(JSON.parse(call('new', '--title', 'First decision', '--tags', 'cli', '--format', 'json')) as unknown).toHaveProperty(['id'], 'first-decision');
  expect(call('show', 'first-decision')).toContain('## Context');
  expect(JSON.parse(call('show', 'first-decision', '--format', 'json'))).toContain('First decision');
  expect(JSON.parse(call('list', '--tag', 'cli', '--status', 'accepted', '--format', 'json'))).toHaveLength(1);
  expect(JSON.parse(call('list', '--tag', 'missing', '--format', 'json'))).toEqual([]);
  expect(call('list')).toContain('First decision');
  call('new', '--title', 'Replacement', '--tags', 'cli');
  expect(listedAdrsSchema.parse(JSON.parse(call('list', '--format', 'json'))).map(row => row.id)).toEqual(['first-decision', 'replacement']);
  expect(call('supersede', 'first-decision', 'replacement')).toContain('replacement');
  expect(JSON.parse(assertBudget('local architecture decision catalog validation', () => call('check', '--format', 'json')))).toEqual({ valid: 2 });
  expect(JSON.parse(call('list', '--status', 'superseded', '--format', 'json'))).toHaveLength(1);
  expect(() => adrWriter.supersedeAdr(root, 'first-decision', 'replacement')).toThrow('active');
  expect(() => adrWriter.supersedeAdr(root, 'replacement', 'replacement')).toThrow('distinct');
  expect(() => adrWriter.supersedeAdr(root, 'replacement', 'missing')).toThrow('active');
  expect(() => adrWriter.supersedeAdr(root, 'missing', 'replacement')).toThrow('active');
});

it('refuses malformed command selectors, unknown catalogs, metadata and tags', () => {
  const { root, call } = fixture();
  for (const args of [[], ['unknown'], ['show'], ['show', '../x'], ['check', 'extra'], ['list', '--title', 'x'], ['new'], ['new', '--title', 'x'], ['show', 'missing'], ['list', '--status', 'draft']]) {
    expect(() => call(...args)).toThrow();
  }
  expect(() => runAdrCli(cliInput(['adr', 'check'], () => {}))).toThrow('adr requires configured project and arguments');
  expect(() => runCli(['adr', 'check'], () => {})).toThrow('requires i247.yaml');
  expect(() => runCli(['adr', 'supersede', 'first-decision', 'replacement', 'third'], () => {})).toThrow('no extra arguments');
  expect(() => runCli(['adr', 'check', '--config', join(root, 'config.yaml')], () => {})).not.toThrow();
  expect(() => adrWriter.newAdr(root, 'Title', ['unknown'])).toThrow('Unknown decision tag');
  expect(() => adrWriter.newAdr(root, '!!!', ['cli'])).toThrow('ASCII');
  expect(() => adrWriter.newAdr(root, 'Title', [''])).toThrow('schema');
  fs.writeFileSync(join(root, 'active', 'bad.md'), 'bad');
  expect(() => call('check')).toThrow('front matter');
});

it('aligns list columns for slug ids, statuses, titles and tags without changing JSON', () => {
  const { root, call } = fixture();
  fs.writeFileSync(join(root, 'tags.json'), '["cli", "verification"]');
  saveAdr(root, adrRecord({ id: 'a-long-slug', title: 'Short', tags: ['verification', 'cli'] }));
  saveAdr(root, adrRecord({ id: 'b', title: 'Longer decision', status: 'deprecated' }), 'archived');
  expect(call('list')).toBe(
    'a-long-slug  accepted    Short            [verification, cli]\n' +
    'b            deprecated  Longer decision  [cli]\n');
  expect(call('list', '--status', 'accepted', '--tag', 'verification')).toBe(
    'a-long-slug  accepted  Short  [verification, cli]\n');
  expect(JSON.parse(call('list', '--format', 'json'))).toEqual([
    { id: 'a-long-slug', title: 'Short', status: 'accepted', tags: ['verification', 'cli'] },
    { id: 'b', title: 'Longer decision', status: 'deprecated', tags: ['cli'] },
  ]);
});

it('renders empty lists and normalizes multiline metadata to one text row only', () => {
  const { root, call } = fixture();
  expect(call('list')).toBe('');
  const title = 'Decision\r\nwith context';
  saveAdr(root, adrRecord({ title }));
  expect(call('list')).toBe('fixture  accepted  Decision with context  [cli]\n');
  expect(call('list', '--tag', 'missing')).toBe('');
  expect(JSON.parse(call('list', '--format', 'json')) as unknown).toHaveProperty(['0', 'title'], title);
});

it('matches only active vocabulary areas and exposes only ids and titles', () => {
  const { root, config } = fixture();
  const project = config;
  saveAdr(root, adrRecord({ id: 'next-fixture', tags: ['cli'] }));
  saveAdr(root, adrRecord({ status: 'deprecated' }), 'archived');
  expect(matchedAdrs(project, ['area:cli'])).toEqual([{ id: 'next-fixture', title: 'Fixture decision' }]);
  expect(matchedAdrs(project, ['cli', 'area:cli'])).toHaveLength(1);
  saveAdr(root, adrRecord({ id: 'earlier' }));
  expect(matchedAdrs(project, ['cli']).map(adr => adr.id)).toEqual(['earlier', 'next-fixture']);
  expect(matchedAdrs(project, ['area:github'])).toEqual([]);
  expect(matchedAdrs(project, [])).toEqual([]);
  project.decisions = 'absent';
  expect(matchedAdrs(project, ['cli'])).toEqual([]);
});

it('validates another repository issue URL in project ADRs and allocates ids across archives', () => {
  const { root } = fixture();
  saveAdr(root, adrRecord({ status: 'deprecated', issues: ['https://github.com/another/repository/issues/1'] }), 'archived');
  expect(adrWriter.newAdr(root, 'Next', ['cli']).id).toBe('next');
  expect(validateAdrCatalog(root)).toBe(2);
});

it.each(['$&', '$`', "$'", '$$'])('preserves literal replacement sequence %s in ADR metadata', token => {
  const { root, call } = fixture();
  const title = `Handle ${token} substitution`;
  const first = createdAdrSchema.parse(JSON.parse(call('new', '--title', title, '--tags', 'cli', '--format', 'json')));
  expect(first.title).toBe(title);
  expect(call('show', first.id)).toContain(title);
  const next = adrWriter.newAdr(root, `Replace ${token} substitution`, ['cli']);
  adrWriter.supersedeAdr(root, first.id, next.id);
  expect(validateAdrCatalog(root)).toBe(2);
  const records = listedAdrsSchema.parse(JSON.parse(call('list', '--format', 'json')));
  expect(records.map(record => record.title)).toEqual([title, next.title]);
  expect(records[0].status).toBe('superseded');
});

it('executes every ADR subcommand from JSON and preserves equivalent flag reads', () => {
  const { root, call } = fixture();
  const input = join(root, 'request.json');
  const json = (request: Record<string, string>) => {
    fs.writeFileSync(input, JSON.stringify({ format: 'json', ...request }));
    let output = '';
    runSynchronousCli(['adr', '--config', join(root, 'config.yaml'), '--input', input], value => { output += value; });
    return output;
  };
  expect(JSON.parse(json({ command: 'new', title: 'JSON decision', tags: 'cli' })) as unknown).toHaveProperty(['id'], 'json-decision');
  for (const command of ['list', 'check']) expect(json({ command })).toBe(call(command, '--format', 'json'));
  expect(json({ command: 'show', id: 'json-decision' })).toBe(call('show', 'json-decision', '--format', 'json'));
  expect(call('show', '--id', 'json-decision', '--format', 'json')).toBe(json({ command: 'show', id: 'json-decision' }));
  call('new', '--title', 'Replacement', '--tags', 'cli');
  expect(JSON.parse(json({ command: 'supersede', id: 'json-decision', 'replacement-id': 'replacement' }))).toBeDefined();
  expect(JSON.parse(json({ command: 'list', status: 'superseded' }))).toHaveLength(1);
});

it('archives without replacement, refuses repeated archival and reserves archived slugs', () => {
  const { call } = fixture();
  call('new', '--title', 'Retired decision', '--tags', 'cli');
  expect(JSON.parse(call('archive', 'retired-decision', '--format', 'json'))).toEqual({ archived: 'retired-decision' });
  expect(call('show', 'retired-decision')).toContain('deprecated');
  expect(() => call('archive', 'retired-decision')).toThrow('active');
  expect(() => call('archive', 'missing')).toThrow('active');
  expect(() => call('new', '--title', 'Retired decision', '--tags', 'cli')).toThrow('slug already exists');
  expect(JSON.parse(call('check', '--format', 'json'))).toEqual({ valid: 1 });
});

it('adds ADRs independently in parallel branch snapshots without changing shared files', () => {
  const { root: first, call: firstCall } = fixture();
  const { root: second, call: secondCall } = fixture();
  for (const root of [first, second]) fs.writeFileSync(join(root, 'README.md'), 'Static rules');
  firstCall('new', '--title', 'Branch alpha', '--tags', 'cli');
  secondCall('new', '--title', 'Branch beta', '--tags', 'cli');
  fs.copyFileSync(join(second, 'active', 'branch-beta.md'), join(first, 'active', 'branch-beta.md'));
  expect(JSON.parse(firstCall('check', '--format', 'json'))).toEqual({ valid: 2 });
  for (const root of [first, second]) expect(fs.readFileSync(join(root, 'README.md'), 'utf8')).toBe('Static rules');
});
