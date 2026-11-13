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

function fixture() {
  const root = adrDirectory();
  fs.writeFileSync(join(root, 'template.md'), fs.readFileSync('docs/adr/template.md', 'utf8'));
  const config = configuration();
  config.projects.example.root = root;
  config.projects.example.context = {};
  config.projects.example.decisions = '.';
  fs.writeFileSync(join(root, 'config.yaml'), stringify(config));
  validateAdrCatalog(root, true);
  const call = (...args: string[]) => {
    let output = '';
    runCli(['adr', '--config', join(root, 'config.yaml'), '--project', 'example', ...args], value => { output += value; });
    return output;
  };
  return { root, config, call };
}

it('creates from the project template, lists, shows, supersedes and checks after restart', () => {
  const { root, call } = fixture();
  expect(JSON.parse(call('new', '--title', 'First decision', '--tags', 'cli', '--format', 'json')).id).toBe('0001');
  expect(call('show', '0001')).toContain('## Context');
  expect(JSON.parse(call('show', '0001', '--format', 'json'))).toContain('First decision');
  expect(JSON.parse(call('list', '--tag', 'cli', '--status', 'accepted', '--format', 'json'))).toHaveLength(1);
  expect(JSON.parse(call('list', '--tag', 'missing', '--format', 'json'))).toEqual([]);
  expect(call('list')).toContain('First decision');
  call('new', '--title', 'Replacement', '--tags', 'cli');
  expect(JSON.parse(call('list', '--format', 'json')).map((row: { id: string }) => row.id)).toEqual(['0001', '0002']);
  expect(call('supersede', '0001', '0002')).toContain('0002');
  expect(JSON.parse(assertBudget('local ADR catalog validation', () => call('check', '--format', 'json')))).toEqual({ valid: 2 });
  expect(JSON.parse(call('list', '--status', 'superseded', '--format', 'json'))).toHaveLength(1);
  expect(() => adrWriter.supersedeAdr(root, '0001', '0002')).toThrow('active');
  expect(() => adrWriter.supersedeAdr(root, '0002', '0002')).toThrow('distinct');
  expect(() => adrWriter.supersedeAdr(root, '0002', '9999')).toThrow('active');
  expect(() => adrWriter.supersedeAdr(root, '9999', '0002')).toThrow('active');
});

it('refuses malformed command selectors, unknown catalogs, metadata and tags', () => {
  const { root, call } = fixture();
  for (const args of [[], ['unknown'], ['show'], ['show', '../x'], ['check', 'extra'], ['list', '--title', 'x'], ['list', '--project', 'missing'], ['new'], ['new', '--title', 'x'], ['show', '9999'], ['list', '--status', 'draft']]) {
    expect(() => call(...args)).toThrow();
  }
  expect(() => runCli(['adr', 'check'], () => {})).toThrow('requires');
  expect(() => runCli(['adr', 'check', '--project', 'example'], () => {})).toThrow('configured');
  expect(() => runCli(['adr', 'supersede', '0001', '0002', '0003', '--project', 'example'], () => {})).toThrow('no extra arguments');
  expect(() => runCli(['adr', 'check', '--config', join(root, 'config.yaml')], () => {})).toThrow('requires');
  expect(() => adrWriter.newAdr(root, 'Title', ['unknown'])).toThrow('Unknown ADR tag');
  expect(() => adrWriter.newAdr(root, '!!!', ['cli'])).toThrow('ASCII');
  expect(() => adrWriter.newAdr(root, 'Title', [''])).toThrow('schema');
  fs.writeFileSync(join(root, 'active', 'bad.md'), 'bad');
  expect(() => call('check')).toThrow('front matter');
});

it('matches only active vocabulary areas and exposes only ids and titles', () => {
  const { root, config } = fixture();
  const project = config.projects.example;
  saveAdr(root, adrRecord({ id: '0043', tags: ['cli'] }));
  saveAdr(root, adrRecord({ status: 'deprecated' }), 'archived');
  expect(matchedAdrs(project, ['area:cli'])).toEqual([{ id: '0043', title: 'Fixture decision' }]);
  expect(matchedAdrs(project, ['cli', 'area:cli'])).toHaveLength(1);
  saveAdr(root, adrRecord({ id: '0041' }));
  expect(matchedAdrs(project, ['cli']).map(adr => adr.id)).toEqual(['0041', '0043']);
  expect(matchedAdrs(project, ['area:github'])).toEqual([]);
  expect(matchedAdrs(project, [])).toEqual([]);
  project.decisions = 'absent';
  expect(matchedAdrs(project, ['cli'])).toEqual([]);
});

it('validates another repository issue URL in project ADRs and allocates ids across archives', () => {
  const { root } = fixture();
  saveAdr(root, adrRecord({ status: 'deprecated', issues: ['https://github.com/another/repository/issues/1'] }), 'archived');
  expect(adrWriter.newAdr(root, 'Next', ['cli']).id).toBe('0043');
  expect(validateAdrCatalog(root)).toBe(2);
});

it.each(['$&', '$`', "$'", '$$'])('preserves literal replacement sequence %s in ADR metadata', token => {
  const { root, call } = fixture();
  const title = `Handle ${token} substitution`;
  const first = JSON.parse(call('new', '--title', title, '--tags', 'cli', '--format', 'json'));
  expect(first.title).toBe(title);
  expect(call('show', first.id)).toContain(title);
  const next = adrWriter.newAdr(root, `Replace ${token} substitution`, ['cli']);
  adrWriter.supersedeAdr(root, first.id, next.id);
  expect(validateAdrCatalog(root)).toBe(2);
  const records = JSON.parse(call('list', '--format', 'json'));
  expect(records.map((record: { title: string }) => record.title)).toEqual([title, next.title]);
  expect(records[0].status).toBe('superseded');
});

it('executes every ADR subcommand from JSON and preserves equivalent flag reads', () => {
  const { root, call } = fixture();
  const input = join(root, 'request.json');
  const json = (request: Record<string, string>) => {
    fs.writeFileSync(input, JSON.stringify({ project: 'example', format: 'json', ...request }));
    let output = '';
    runCli(['adr', '--config', join(root, 'config.yaml'), '--input', input], value => { output += value; });
    return output;
  };
  expect(JSON.parse(json({ command: 'new', title: 'JSON decision', tags: 'cli' })).id).toBe('0001');
  for (const command of ['list', 'check']) expect(json({ command })).toBe(call(command, '--format', 'json'));
  expect(json({ command: 'show', id: '0001' })).toBe(call('show', '0001', '--format', 'json'));
  expect(call('show', '--id', '0001', '--format', 'json')).toBe(json({ command: 'show', id: '0001' }));
  call('new', '--title', 'Replacement', '--tags', 'cli');
  expect(JSON.parse(json({ command: 'supersede', id: '0001', 'replacement-id': '0002' }))).toBeDefined();
  expect(JSON.parse(json({ command: 'list', status: 'superseded' }))).toHaveLength(1);
});
