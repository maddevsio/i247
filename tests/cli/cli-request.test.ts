import * as fixture from '../fixtures/fixture.js';
import { z } from 'zod';
import * as fs from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as paths from 'node:path';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import * as requests from '../../src/cli/cli-request.js';
import * as schemas from '../../src/cli/command-schema.js';
import * as outputSchemas from '../../src/cli/command-output-schema.js';
import { runCli } from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { invokeMainInput } from '../fixtures/main-fixture.js';

vi.mock('node:fs', { spy: true });
const fixtureFile = fixture.scopedConfigFile();
const selectorSamples: Record<string, string> = { mode: 'head', action: 'keep', lane: 'candidate', to: 'owner' };

it.each(commandCatalog)('uses one schema for both request modes of $name', entry => {
  const directory = temporaryDirectory('dual-request-');
  try {
    const input = schemas.commandSchema(entry.name);
    const subcommand = entry.name === 'schedule' ? 'run' : entry.name === 'adr' ? 'new' : entry.name === 'handover' ? 'read' : 'show';
    const sample = Object.fromEntries(Object.entries(schemas.commandFields(entry.name)).map(([key, schema]) => {
      const value = key === 'rollback' ? false : key === 'command' ? subcommand : ['id', 'replacement-id'].includes(key) ? '0007' : key === 'config' ? fixtureFile.path : key === 'verdict' && entry.name === 'decide' ? 'accept' : ['quiet', 'wait', 'dry-run', 'apply', 'rollback', 'retry', 'inventory', 'defaults'].includes(key) ? true : ['issue', 'pr', 'row', 'max', 'run', 'tick-seconds'].includes(key) ? '1' : key === 'verdict' && entry.name === 'review' ? 'approve' : key === 'format' ? 'json' : selectorSamples[key] ?? 'example';
      expect(schema.safeParse(value).success).toBe(true);
      return [key, value];
    }));
    if (entry.name === 'adr') for (const key of ['id', 'replacement-id', 'tag', 'status']) delete sample[key];
    const { role, session, ...body } = sample;
    const identity = { ...(role ? { role } : {}), ...(session ? { session } : {}) };
    const path = paths.join(directory.path, 'request.json');
    fs.writeFileSync(path, JSON.stringify(body));
    const positionals = [entry.name];
    const flags = requests.requestValues(entry.name, sample, positionals);
    const json = requests.requestValues(entry.name, { input: path, ...identity }, [entry.name]);
    expect(json).toEqual(flags);
    let printed = '';
    runCli([entry.name, '--schema'], text => { printed = text; });
    expect(JSON.parse(printed)).toEqual(schemas.schemaDocument(entry.name));
    expect(z.fromJSONSchema(JSON.parse(printed).input).safeParse(body).success).toBe(true);
    expect(input.safeParse(sample).success).toBe(true);
  } finally { directory.remove(); }
});

it('refuses malformed JSON, invalid types, unknown fields, mixed input and forged identity', () => {
  const directory = temporaryDirectory('dual-refusals-');
  const file = paths.join(directory.path, 'input.json');
  try {
    for (const body of ['{', 'null', '[]', '1', '{"role":"coordinator"}', '{"session":"other"}', '{"project":false}', '{"unknown":1}']) {
      fs.writeFileSync(file, body);
      expect(() => requests.requestValues('board', { input: file }, ['board'])).toThrow();
    }
    fs.writeFileSync(file, '{"project":"example","config":"test.yaml"}');
    expect(() => requests.requestValues('board', { input: file, issue: '1' }, ['board'])).toThrow('OR JSON');
    expect(() => requests.requestValues('board', { input: file, config: 'other' }, ['board'])).toThrow('Duplicate');
    expect(() => requests.requestValues('board', { input: '/missing/request' }, ['board'])).toThrow('readable');
    fs.writeFileSync(file, '{"format":"json"}');
    expect(() => requests.requestValues('board', { input: file, project: 'example' }, ['board'])).toThrow('OR JSON');
    for (const value of ['0', '-1', '2.2', '9007199254740992']) expect(schemas.commandSchema('task-status').safeParse({ project: 'example', issue: value }).success).toBe(false);
    for (const command of ['missing', 'constructor', '__proto__']) expect(() => schemas.commandSchema(command)).toThrow('Unknown command');
  } finally { directory.remove(); }
});

it('skips request validation only for discovery, compatibility tools and parse-only callers', () => {
  for (const [enabled, command, flags] of [[false, 'board', {}], [true, undefined, {}], [true, 'help', {}], [true, 'github-call', {}], [true, 'board', { help: true }], [true, 'board', { schema: true }]] as const) {
    expect(requests.validatedRequest(enabled, command, flags, [])).toBe(flags);
  }
  expect(() => requests.validatedRequest(true, 'board', {}, [])).toThrow('requires');
});

it('declares object outputs with additive facts, required result fields and inventory rows', () => {
  expect(outputSchemas.commandOutputSchema('task-impl').safeParse({ command: 'task-impl', alias: 'worker', next: 'inspect', future: { fact: true } }).success).toBe(true);
  expect(outputSchemas.commandOutputSchema('task-impl').safeParse({}).success).toBe(false);
  expect(outputSchemas.commandOutputSchema('board').safeParse({ tasks: [] }).success).toBe(true);
  expect(outputSchemas.commandOutputSchema('github-inventory').safeParse([{ verb: 'board', REST: 1 }]).success).toBe(true);
});

it('produces identical read output through flags, JSON files and stdin without external reads', async () => {
  const { execFileSync } = await import('node:child_process');
  const directory = temporaryDirectory('dual-stdin-');
  try {
    const path = paths.join(directory.path, 'request.json');
    fs.writeFileSync(path, '{"format":"json"}');
    const outputs: string[] = [];
    runCli(['github-inventory', '--format', 'json'], text => outputs.push(text));
    runCli(['github-inventory', '--input', path], text => outputs.push(text));
    outputs.push(execFileSync('bin/i247', ['github-inventory', '--input', '-'], { input: '{"format":"json"}', encoding: 'utf8' }));
    expect(outputs[1]).toBe(outputs[0]);
    expect(outputs[2]).toBe(outputs[0]);
    expect(outputSchemas.commandOutputSchema('github-inventory').safeParse(JSON.parse(outputs[0])).success).toBe(true);
  } finally { directory.remove(); }
}, 30000);

it('reads stdin through the controlled filesystem boundary and honors fallback configuration', () => {
  const read = vi.spyOn(fs, 'readFileSync').mockReturnValue('{"format":"json"}');
  try {
    expect(requests.requestValues('github-inventory', { input: '-' }, ['github-inventory'])).toEqual({ format: 'json' });
    expect(read).toHaveBeenCalledWith(0, 'utf8');
  } finally { read.mockRestore(); }
  const output: string[] = [];
  runCli(['github-inventory', '--default-config', '/fallback'], text => output.push(text));
  expect(output[0]).toContain('REST');
});

it('returns one sanitized refusal line for malformed stdin and schema violations', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const input of ['{\ninvalid', '{"format":42}', '{"unknown\\nfield":true}']) {
    const result = input.startsWith('{\n')
      ? spawnSync('bin/i247', ['github-inventory', '--input', '-'], { input, encoding: 'utf8' })
      : await invokeMainInput('github-inventory', input);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr.split('\n').filter(line => line.startsWith('refused:'))).toHaveLength(1);
    expect(result.stderr).not.toContain(' at ');
  }
}, 30000);

it('validates the documented JSON write payload independently of trusted startup identity', () => {
  const payload = { project: 'i247', issue: '287', pr: '327', summary: 'Verified result' };
  const input = z.fromJSONSchema(schemas.schemaDocument('task-impl').input);
  expect(input.safeParse(payload).success).toBe(true);
  expect(input.safeParse({ ...payload, role: 'implementer', session: 'forged' }).success).toBe(false);
  const temp = temporaryDirectory('payload-identity-');
  try {
    const file = paths.join(temp.path, 'payload.json'); fs.writeFileSync(file, JSON.stringify(payload));
    expect(requests.requestValues('task-impl', { input: file, role: 'implementer', session: 'trusted' }, ['task-impl'])).toEqual({ ...payload, role: 'implementer', session: 'trusted' });
  } finally { temp.remove(); }
});


it('emits and enforces configured verdict enums using trusted startup context', () => {
  const factory = fixture.configuration();
  factory.projects.example.githubReadiness!.decisions = { review: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Review', verdicts: { positive: 'ship', negative: 'block' }, required: 'all', kind: 'agent', guidance: 'code-review', humanHandoff: false } };
  const temp = temporaryDirectory('configured-schema-');
  try {
    const config = `${temp.path}/config.json`; fs.writeFileSync(config, JSON.stringify(factory));
    for (const command of ['review', 'decide']) {
      const selectors = { config, project: 'example', role: 'reviewer', session: 'trusted' };
      let printed = ''; runCli([command, '--schema', '--config', config, '--project', 'example', '--role', 'reviewer'], text => { printed = text; });
      const schema = z.fromJSONSchema(JSON.parse(printed).input);
      const file = `${temp.path}/request.json`;
      fs.writeFileSync(file, JSON.stringify({ project: 'example', issue: '287', pr: '327', text: 'Evidence', verdict: 'ship' }));
      expect(requests.requestValues(command, { input: file, role: 'reviewer', session: 'trusted' }, [command], config).verdict).toBe('ship');
      for (const verdict of ['ship', 'block', 'approve', 'unexpected']) {
        const payload = { project: 'example', issue: '287', pr: '327', text: 'Evidence', verdict };
        const valid = ['ship', 'block'].includes(verdict);
        expect(schema.safeParse(payload).success).toBe(valid);
        expect(schemas.commandSchema(command, selectors).safeParse({ ...payload, ...selectors }).success).toBe(valid);
      }
    }
    expect(schemas.schemaDocument('decide', { project: 'missing' }, factory).input).toBeDefined();
    expect(schemas.schemaDocument('review', { project: 'example', role: 'missing' }, factory).input).toBeDefined();
    expect(schemas.schemaDocument('decide', { project: 'example' }, factory).input).toBeDefined();
  } finally { temp.remove(); }
});


it.each([
  ['command-help', { project: 'i247', command: 'board' }, ['command-help', 'capacity']],
  ['adr', { project: 'i247', command: 'list', title: 'Unexpected creation', tags: 'cli' }, ['adr', 'new']],
] as const)('refuses file/stdin JSON combined with operation positionals for %s', (command, payload, selected) => {
  const temp = temporaryDirectory('mixed-json-command-');
  try {
    const file = paths.join(temp.path, 'payload.json'); fs.writeFileSync(file, JSON.stringify(payload));
    const positionals = [...selected];
    expect(() => requests.requestValues(command, { input: file }, positionals)).toThrow('OR JSON');
    expect(positionals).toEqual(selected);
    const read = vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(payload));
    try { expect(() => requests.requestValues(command, { input: '-' }, [...selected])).toThrow('OR JSON'); }
    finally { read.mockRestore(); }
  } finally { temp.remove(); }
});

it('requires request flags to stay inside JSON while allowing global selectors', () => {
  const temp = temporaryDirectory('json-request-flags-');
  try {
    const file = paths.join(temp.path, 'payload.json');
    fs.writeFileSync(file, '{"project":"i247"}');
    expect(requests.requestValues('board', { input: file, config: fixtureFile.path, format: 'json' }, ['board'])).toEqual({ project: 'i247', config: fixtureFile.path, format: 'json' });
    fs.writeFileSync(file, '{}');
    expect(() => requests.requestValues('board', { input: file, project: 'i247' }, ['board'])).toThrow('OR JSON');
  } finally { temp.remove(); }
});

it('rejects standalone HTML formats in flags and JSON requests before output', () => {
  const write = vi.fn();
  for (const command of ['capacity', 'board', 'owner-report', 'github-inventory']) {
    expect(schemas.commandFields(command).format.safeParse('html').success).toBe(false);
    expect(() => runCli([command, '--format', 'html'], write)).toThrow('Output format must be');
  }
  const temp = temporaryDirectory('removed-html-output-');
  try {
    const file = paths.join(temp.path, 'request.json'); fs.writeFileSync(file, '{"format":"html"}');
    expect(() => runCli(['github-inventory', '--input', file], write)).toThrow('schema-valid');
    expect(write).not.toHaveBeenCalled();
  } finally { temp.remove(); }
});
