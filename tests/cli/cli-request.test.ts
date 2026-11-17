import * as fs from 'node:fs';
import { expect, it, vi } from 'vitest';
import { requestValues, validatedRequest } from '../../src/cli/cli-request.js';
import { jsonFileFixture } from '../fixtures/input/json-file.js';
import { runCli } from '../../src/cli/cli.js';

vi.mock('node:fs', { spy: true });

it('refuses malformed JSON, invalid types, unknown fields, mixed input and forged identity', () => {
  const request = jsonFileFixture({});
  const file = request.path;
  try {
    for (const body of ['{', 'null', '[]', '1', '{"role":"coordinator"}', '{"session":"other"}', '{"project":false}', '{"unknown":1}']) {
      request.writeSource(body);
      expect(() => requestValues('board', { input: file }, ['board'])).toThrow();
    }
    request.write({ project: 'example', config: 'test.yaml' });
    expect(() => requestValues('board', { input: file, issue: '1' }, ['board'])).toThrow('OR JSON');
    expect(() => requestValues('board', { input: file, config: 'other' }, ['board'])).toThrow('Duplicate');
    expect(() => requestValues('board', { input: '/missing/request' }, ['board'])).toThrow('readable');
    request.write({ format: 'json' });
    expect(() => requestValues('board', { input: file, project: 'example' }, ['board'])).toThrow('OR JSON');
  } finally { request.remove(); }
});

it('skips request validation only for discovery, compatibility tools and parse-only callers', () => {
  for (const [enabled, command, flags] of [[false, 'board', {}], [true, undefined, {}], [true, 'help', {}], [true, 'github-call', {}], [true, 'board', { help: true }], [true, 'board', { schema: true }]] as const) {
    expect(validatedRequest(enabled, command, flags, [])).toBe(flags);
  }
  expect(() => validatedRequest(true, 'task-start', {}, [])).toThrow('requires');
});

it.each([
  ['command-help', { project: 'i247', command: 'board' }, ['command-help', 'capacity']],
  ['adr', { project: 'i247', command: 'list', title: 'Unexpected creation', tags: 'cli' }, ['adr', 'new']],
] as const)('refuses file/stdin JSON combined with operation positionals for %s', (command, payload, selected) => {
  const request = jsonFileFixture(payload);
  try {
    const file = request.path;
    const positionals = [...selected];
    expect(() => requestValues(command, { input: file }, positionals)).toThrow('OR JSON');
    expect(positionals).toEqual(selected);
    const read = vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(payload));
    try { expect(() => requestValues(command, { input: '-' }, [...selected])).toThrow('OR JSON'); }
    finally { read.mockRestore(); }
  } finally { request.remove(); }
});

it('requires request flags to stay inside JSON while allowing global selectors', async () => {
  const { fixtureConfigFile } = await import('../fixtures/config-file.js');
  const fixtureFile = fixtureConfigFile();
  const request = jsonFileFixture({ project: 'i247' });
  try {
    const file = request.path;
    expect(requestValues('board', { input: file, config: fixtureFile.path, format: 'json' }, ['board'])).toEqual({ project: 'i247', config: fixtureFile.path, format: 'json' });
    request.write({});
    expect(() => requestValues('board', { input: file, project: 'i247' }, ['board'])).toThrow('OR JSON');
  } finally { request.remove(); fixtureFile.remove(); }
});

it('produces identical read output through flags, JSON files and stdin without external reads', async () => {
  const { execFileSync } = await import('node:child_process');
  const { commandOutputSchema } = await import('../../src/cli/command-output-schema.js');
  const request = jsonFileFixture({ format: 'json' });
  try {
    const path = request.path;
    const outputs: string[] = [];
    runCli(['github-inventory', '--format', 'json'], text => outputs.push(text));
    runCli(['github-inventory', '--input', path], text => outputs.push(text));
    outputs.push(execFileSync('bin/i247', ['github-inventory', '--input', '-'], { input: '{"format":"json"}', encoding: 'utf8' }));
    expect(outputs[1]).toBe(outputs[0]);
    expect(outputs[2]).toBe(outputs[0]);
    expect(commandOutputSchema('github-inventory').safeParse(JSON.parse(outputs[0])).success).toBe(true);
  } finally { request.remove(); }
}, 30000);

it('reads stdin through the controlled filesystem boundary and honors fallback configuration', () => {
  const read = vi.spyOn(fs, 'readFileSync').mockReturnValue('{"format":"json"}');
  try {
    expect(requestValues('github-inventory', { input: '-' }, ['github-inventory'])).toEqual({ format: 'json' });
    expect(read).toHaveBeenCalledWith(0, 'utf8');
  } finally { read.mockRestore(); }
  const output: string[] = [];
  runCli(['github-inventory', '--default-config', '/fallback'], text => output.push(text));
  expect(output[0]).toContain('REST');
});

it('returns one sanitized refusal line for malformed stdin and schema violations', async () => {
  const { spawnSync } = await import('node:child_process');
  const { invokeMainInput } = await import('../fixtures/main-fixture.js');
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
