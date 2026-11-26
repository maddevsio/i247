import { expect, it, vi, afterEach } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import * as runtime from '../../src/runtime/harness-runtime.js';
import { schemaFlags } from '../../src/cli/command-schema.js';
import { cliInput } from '../../src/cli/cli-input.js';

afterEach(() => vi.restoreAllMocks());
it('shows every catalog verb and its flags without loading configuration or admitting writes', async () => {
  const output: string[] = [];
  for (const args of [[], ['--help'], ['--format', 'json'], ['help'], ['board', '--help', '--format', 'json', '--config', '/missing-config']]) await runCli(args, text => output.push(text));
  for (const entry of commandCatalog) {
    expect(output[0]).toContain(entry.name);
    expect(entry.inputs).not.toMatch(/\b[A-Z][A-Z_]*=/);
    await runCli([entry.name, '--help'], text => output.push(text));
    expect(output.at(-1)).toContain(schemaFlags(entry.name));
  }
  expect(() => runCli(['invalid', '--help'], () => {})).toThrow('Unknown command');
});
it('routes compatibility publication verbs through the existing trusted tool handlers', () => {
  for (const [verb, tool] of [['task-update', 'github.update'], ['task-decision', 'github.decision']]) {
    expect(cliInput([verb!], () => {}).positionals).toEqual(['github-call', tool]);
    expect(() => runCli([verb!], () => {})).toThrow('schema-valid input');
  }
});
it('routes explicit runtime actions with runtime and revision defaults', async () => {
  const update = vi.spyOn(runtime, 'updateRuntime').mockReturnValue(false);
  const root = vi.spyOn(runtime, 'runtimeRoot').mockReturnValue('/tmp/default-runtime');
  expect(() => runCli(['harness-install'], () => {})).toThrow('require --config');
  await runCli(['harness-install', '--config', 'example.yaml'], () => {});
  expect(update).toHaveBeenLastCalledWith('harness-install', '/tmp/default-runtime', 'example.yaml', 'origin/main', undefined, expect.any(Function));
  await runCli(['harness-install', '--config', 'example.yaml', '--runtime', '/tmp/selected', '--ref', 'HEAD'], () => {});
  expect(update).toHaveBeenLastCalledWith('harness-install', '/tmp/selected', 'example.yaml', 'HEAD', undefined, expect.any(Function));
  expect(root).toHaveBeenCalledOnce();
  update.mockImplementation(() => { throw new Error('runtime failed'); });
  expect(() => runCli(['harness-install', '--config', 'example.yaml'], () => {})).toThrow('runtime failed');
  expect(() => runCli(['harness-update', '--help'], () => {})).toThrow('Unknown command');
});

it.each(commandCatalog)('parses the advertised $name usage', entry => {
  const args = entry.inputs.replaceAll('[', '').replaceAll(']', '').split(/\s+/)
    .map(token => token.split('|')[0]!).map(token => token === '<command>' ? 'task-update' : token);
  const parsed = cliInput([entry.name, ...args], () => {});
  let positionals;
  if (entry.name === 'adr') positionals = ['adr', '<subcommand>', '<id>', '<replacement-id>'];
  else if (entry.name === 'command-help') positionals = ['command-help', 'task-update'];
  else if (entry.name === 'handover') positionals = ['handover', 'read'];
  else if (entry.name === 'schedule') positionals = ['schedule', 'task-update'];
  else if (['config', 'state'].includes(entry.name)) positionals = [entry.name, '<subcommand>'];
  else if (['task-update', 'task-decision'].includes(entry.name)) positionals = ['github-call', entry.name === 'task-update' ? 'github.update' : 'github.decision'];
  else positionals = [entry.name];
  expect(parsed.positionals).toEqual(positionals);
});

it('refuses extra command-help positionals rather than discarding them', () => {
  expect(() => runCli(['command-help', 'board', 'ignored-extra'], () => {})).toThrow('no extra arguments');
});
