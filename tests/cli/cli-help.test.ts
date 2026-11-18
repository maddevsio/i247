import { expect, it, vi, afterEach } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import * as runtime from '../../src/runtime/harness-runtime.js';
import { schemaFlags } from '../../src/cli/command-schema.js';
import { cliInput } from '../../src/cli/cli-input.js';

afterEach(() => vi.restoreAllMocks());
it('shows every catalog verb and its flags without loading configuration or admitting writes', () => {
  const output: string[] = [];
  for (const args of [[], ['--help'], ['--format', 'json'], ['help'], ['board', '--help', '--format', 'json', '--config', '/missing-config']]) runCli(args, text => output.push(text));
  for (const entry of commandCatalog) {
    expect(output[0]).toContain(entry.name);
    expect(entry.inputs).not.toMatch(/\b[A-Z][A-Z_]*=/);
    runCli([entry.name, '--help'], text => output.push(text));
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
it('routes explicit runtime actions with runtime and revision defaults', () => {
  const update = vi.spyOn(runtime, 'updateRuntime').mockImplementation(() => {});
  const root = vi.spyOn(runtime, 'runtimeRoot').mockReturnValue('/tmp/default-runtime');
  expect(() => runCli(['harness-install'], () => {})).toThrow('require --config');
  runCli(['harness-install', '--config', 'example.yaml'], () => {});
  expect(update).toHaveBeenLastCalledWith('harness-install', '/tmp/default-runtime', 'example.yaml', 'origin/main', undefined, expect.any(Function));
  runCli(['harness-update', '--config', 'example.yaml', '--runtime', '/tmp/selected', '--ref', 'HEAD'], () => {});
  expect(update).toHaveBeenLastCalledWith('harness-update', '/tmp/selected', 'example.yaml', 'HEAD', undefined, expect.any(Function));
  expect(root).toHaveBeenCalledOnce();
  update.mockImplementation(() => { throw new Error('runtime failed'); });
  expect(() => runCli(['harness-update', '--config', 'example.yaml'], () => {})).toThrow('runtime failed');
});

it.each(commandCatalog)('parses the advertised $name usage', entry => {
  const args = entry.inputs.replaceAll('[', '').replaceAll(']', '').split(/\s+/)
    .map(token => token.split('|')[0]!).map(token => token === '<command>' ? 'task-update' : token);
  const parsed = cliInput([entry.name, ...args], () => {});
  const positionals = entry.name === 'adr' ? ['adr', '<subcommand>', '<id>', '<replacement-id>'] : entry.name === 'command-help' ? ['command-help', 'task-update']
    : entry.name === 'handover' ? ['handover', 'read'] : entry.name === 'schedule' ? ['schedule', 'task-update'] : ['config', 'state'].includes(entry.name) ? [entry.name, '<subcommand>'] : ['task-update', 'task-decision'].includes(entry.name) ? ['github-call', entry.name === 'task-update' ? 'github.update' : 'github.decision'] : [entry.name];
  expect(parsed.positionals).toEqual(positionals);
});

it('refuses extra command-help positionals rather than discarding them', () => {
  expect(() => runCli(['command-help', 'board', 'ignored-extra', '--project', 'i247'], () => {})).toThrow('no extra arguments');
});
