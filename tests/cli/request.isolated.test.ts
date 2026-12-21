import { execFileSync } from 'node:child_process';
import { commandOutputSchema } from '../../src/cli/command-output-schema.js';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import * as fs from 'node:fs';
import { expect, it, vi } from 'vitest';
import { requestValues, validatedRequest } from '../../src/cli/request.js';
import { jsonFileFixture, testJsonFile } from '../fixtures/input/json-file.js';
import { runCli } from '../../src/cli/cli.js';

vi.mock('node:fs', { spy: true });

it('refuses malformed JSON, invalid types, unknown fields, mixed input and forged identity', () => {
  const request = jsonFileFixture({});
  const file = request.path;
  try {
    for (const body of ['{', 'null', '[]', '1', '{"role":"coordinator"}', '{"session":"other"}', '{"project":"example"}', '{"unknown":1}']) {
      request.writeSource(body);
      expect(() => requestValues('board', { input: file }, ['board'])).toThrow();
    }
    request.write({ config: 'test.yaml' });
    expect(() => requestValues('board', { input: file, issue: '1' }, ['board'])).toThrow('OR JSON');
    expect(() => requestValues('board', { input: file, config: 'other' }, ['board'])).toThrow('Duplicate');
    expect(() => requestValues('board', { input: '/missing/request' }, ['board'])).toThrow('readable');
    request.write({ format: 'json' });
    expect(() => requestValues('board', { input: file, issue: '8' }, ['board'])).toThrow('OR JSON');
  } finally { request.remove(); }
});

it('skips request validation only for discovery, compatibility tools and parse-only callers', () => {
  for (const [enabled, command, flags] of [[false, 'board', {}], [true, undefined, {}], [true, 'help', {}], [true, 'github-call', {}], [true, 'board', { help: true }], [true, 'board', { schema: true }]] as const) {
    expect(validatedRequest(enabled, command, flags, [])).toBe(flags);
  }
  expect(() => validatedRequest(true, 'task-start', {}, [])).toThrow('requires');
});

it.each([
  ['command-help', { command: 'board' }, ['command-help', 'capacity']],
  ['adr', { command: 'list', title: 'Unexpected creation', tags: 'cli' }, ['adr', 'new']],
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
  const request = jsonFileFixture({});
  try {
    const file = request.path;
    expect(requestValues('board', { input: file, config: fixtureFile.path, format: 'json' }, ['board'])).toEqual({ config: fixtureFile.path, format: 'json' });
    request.write({});
    expect(() => requestValues('board', { input: file, issue: '8' }, ['board'])).toThrow('OR JSON');
  } finally { request.remove(); fixtureFile.remove(); }
});

it('produces identical read output through flags, JSON files and stdin without external reads', async () => {
  const request = testJsonFile({ format: 'json' });
  const path = request.path;
  const outputs: string[] = [];
  await runCli(['github-inventory', '--format', 'json'], text => outputs.push(text));
  await runCli(['github-inventory', '--input', path], text => outputs.push(text));
  outputs.push(execFileSync('bin/i247', ['github-inventory', '--input', '-'], { input: '{"format":"json"}', encoding: 'utf8' }));
  expect(outputs[1]).toBe(outputs[0]);
  expect(outputs[2]).toBe(outputs[0]);
  expect(commandOutputSchema('github-inventory').safeParse(JSON.parse(outputs[0])).success).toBe(true);
}, 30000);

it('reads stdin through the controlled filesystem boundary and honors fallback configuration', async () => {
  const read = vi.spyOn(fs, 'readFileSync').mockReturnValue('{"format":"json"}');
  try {
    expect(requestValues('github-inventory', { input: '-' }, ['github-inventory'])).toEqual({ format: 'json' });
    expect(read).toHaveBeenCalledWith(0, 'utf8');
  } finally { read.mockRestore(); }
  const output: string[] = [];
  await runCli(['github-inventory', '--default-config', '/fallback'], text => output.push(text));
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

it('routes discovery and an explicit override to independent config authority and state', async () => {
  const alpha = stateInstallation('alpha', 'i247.yaml');
  const beta = stateInstallation('beta');
  beta.config.roles.coordinator.permissions = beta.config.roles.coordinator.permissions.filter(permission => permission !== 'config.operational');
  for (const installation of [alpha, beta]) {
    installation.config.githubReadiness!.testFixture = true;
    fs.writeFileSync(installation.file, stringify(installation.config));
  }
  const nested = join(alpha.temp.path, 'nested');
  fs.mkdirSync(nested);
  const run = async (...args: string[]): Promise<unknown> => {
    let output = '';
    await runCli([...args, '--format', 'json'], text => { output += text; });
    return JSON.parse(output);
  };
  const alphaArgs = ['--default-config', beta.file];
  const betaArgs = [...alphaArgs, '--config', beta.file];
  const bind = ['state', 'bind', '--key', 'coordinator', '--value', 'alpha-thread', '--text', 'Observed host receipt', '--session', 'operator'];
  const cwd = process.cwd();
  try {
    process.chdir(nested);
    for (const [id, selectors] of [['alpha', alphaArgs], ['beta', betaArgs]] as const) {
      expect(await run('config', 'show', ...selectors)).toHaveProperty('project', id);
      expect(await run('state', 'initialize', ...selectors, '--role', 'supervisor', '--session', 'operator', '--value', `acknowledge-unknown:${id}`)).toHaveProperty('initialized', true);
    }
    await run(...bind, '--role', 'coordinator', ...alphaArgs);
    const betaBeforeRefusal = beta.store.read();
    await expect(run(...bind, '--role', 'coordinator', ...betaArgs)).rejects.toThrow('Forbidden: config.operational');
    expect(beta.store.read()).toEqual(betaBeforeRefusal);
    await run(...bind, '--role', 'supervisor', ...betaArgs);
    expect(alpha.store.read()?.bindings.coordinator?.threadId).toBe('alpha-thread');
    expect(beta.store.read()?.bindings.coordinator?.threadId).toBe('alpha-thread');
    const betaBefore = beta.store.read();
    await run(...bind.map(arg => arg === 'alpha-thread' ? 'alpha-next' : arg), '--role', 'coordinator', ...alphaArgs);
    expect(alpha.store.read()?.bindings.coordinator?.threadId).toBe('alpha-next');
    expect(beta.store.read()).toEqual(betaBefore);
  } finally { process.chdir(cwd); }
});

it.each(['review', 'decide'])('explains required notes and verdict options at the %s entry point', async command => {
  const args = [command, '--role', 'reviewer', '--session', 'worker', '--issue', '8', '--pr', '17'];
  const write = vi.fn();
  await runCli([command, '--help'], write);
  expect(write).toHaveBeenCalledWith(expect.stringContaining('Required: --notes or --text'));
  expect(() => runCli([...args, '--verdict', 'approve'], write)).toThrow('provide --notes or --text');
  expect(() => runCli([...args, '--verdict', 'maybe', '--text', 'Checked'], write)).toThrow(/verdict:.*approve.*changes/);
});

it.each([
  [['ci-status', '--pr', '17'], 'i247 ci-status --pr N'],
  [['briefing'], 'i247 briefing --role ROLE [--issue N]'],
  [['briefing', '--check-startup', 'startup.md'], 'i247 briefing --role ROLE --check-startup PATH --session ID'],
] as const)('shows the supported command when task selectors are copied into %j', (args, usage) => {
  expect(() => runCli([...args, '--role', 'reviewer', '--session', 'worker', '--issue', '8', '--checkout', '/work'], vi.fn()))
    .toThrow(usage);
});
