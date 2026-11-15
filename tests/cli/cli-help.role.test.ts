import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as input from '../../src/cli/cli-input.js';
import * as read from '../../src/cli/cli-read.js';
import * as help from '../../src/cli/cli-help.js';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { scopedConfigFile } from '../fixtures/fixture.js';

const file = scopedConfigFile();
it.each(['implementer', 'reviewer'])('focuses help for the %s fixture and exposes the full catalog on request', role => {
  const fixture = JSON.parse(readFileSync(new URL(`../fixtures/role-help/${role}.json`, import.meta.url), 'utf8'));
  const args = ['help', '--config', file.path, '--role', fixture.role];
  const output: string[] = [];
  runCli(args, text => output.push(text));
  runCli([...args, '--format', 'json'], text => output.push(text));
  const names = JSON.parse(output[1]).commands.map((entry: { name: string }) => entry.name);
  for (const name of fixture.includes) {
    expect(names).toContain(name);
    expect(output[0]).toContain(`i247 ${name} `);
  }
  for (const name of fixture.excludes) expect(names).not.toContain(name);
  expect(output[0]).toContain('task-status for the current stage');
  runCli([...args, '--all', '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output[2]).commands).toEqual(commandCatalog);
});

it('reports missing or unknown role configuration without observing live work', () => {
  expect(() => help.cliHelp('help', { role: 'implementer' })).toThrow('requires --config');
  expect(() => runCli(['help', '--config', file.path, '--role', 'missing'], () => {})).toThrow('Unknown role');
});

it('requires an explicit role for command-help', () => {
  const args = ['command-help', 'board', '--config', file.path, '--project', 'example'];
  expect(() => runCli(args, () => {})).toThrow('role');
  expect(() => read.showCommandHelp(input.cliInput(args, () => {}))).toThrow('role');
});
