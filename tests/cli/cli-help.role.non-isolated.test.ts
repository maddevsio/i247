import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as input from '../../src/cli/cli-input.js';
import * as read from '../../src/cli/cli-read.js';
import * as help from '../../src/cli/cli-help.js';
import { commandCatalog, commandHelp, roleCommands } from '../../src/cli/command-catalog.js';
import type { Capability } from '../../src/config/config.js';
import { loadConfig } from '../../src/config/config-file.js';
import { scopedConfigFile } from '../fixtures/fixture.js';

const file = scopedConfigFile();
const names = z.array(z.string());
const roleHelpFixture = z.object({ role: z.string(), includes: names, excludes: names });
const helpOutput = z.object({ commands: z.array(z.object({ name: z.string() })) });

it.each(['task-assign', 'task-release'] as const)('exposes %s only with transport and matching operation permission regardless of role name', command => {
  const config = loadConfig(file.path);
  const permission = command === 'task-assign' ? 'task.assign' : 'task.release';
  const other = command === 'task-assign' ? 'task.release' : 'task.assign';
  expect(commandCatalog.find(entry => entry.name === command)?.permission).toBe(permission);
  for (const role of ['coordinator', 'planner']) {
    config.roles[role] = { ...config.roles.coordinator, permissions: [] };
    const available = () => roleCommands(config, role).some(entry => entry.command === `i247 ${command}`);
    const describe = () => commandHelp(config, role, command, 'example', file.path);
    for (const permissions of [[], ['github.update'], [permission], ['github.update', other]] as Capability[][]) {
      config.roles[role].permissions = permissions;
      expect(available()).toBe(false);
      expect(describe).toThrow('Command unavailable for configured role');
    }
    config.roles[role].permissions = ['github.update', permission];
    expect(available()).toBe(true);
    expect(describe().command).toContain(`--role ${role}`);
  }
});

it.each(['implementer', 'reviewer', 'supervisor', 'coordinator'])('focuses help for the %s fixture and exposes the full catalog on request', async role => {
  const fixture = roleHelpFixture.parse(JSON.parse(readFileSync(new URL(`../fixtures/role-help/${role}.json`, import.meta.url), 'utf8')));
  const args = ['help', '--config', file.path, '--role', fixture.role];
  const output: string[] = [];
  await runCli(args, text => output.push(text));
  await runCli([...args, '--format', 'json'], text => output.push(text));
  const names = helpOutput.parse(JSON.parse(output[1])).commands.map(entry => entry.name);
  for (const name of fixture.includes) {
    expect(names).toContain(name);
    expect(output[0]).toContain(`i247 ${name} `);
  }
  for (const name of fixture.excludes) expect(names).not.toContain(name);
  expect(output[0]).toContain('task-status for the current stage');
  await runCli([...args, '--all', '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output[2]) as unknown).toHaveProperty(['commands'], commandCatalog);
});

it('reports missing or unknown role configuration without observing live work', () => {
  expect(() => help.cliHelp('help', { role: 'implementer' })).toThrow('requires --config');
  expect(() => runCli(['help', '--config', file.path, '--role', 'missing'], () => {})).toThrow('Unknown role');
});

it('requires an explicit role for command-help', () => {
  const args = ['command-help', 'board', '--config', file.path];
  expect(() => runCli(args, () => {})).toThrow('role');
  expect(() => read.showCommandHelp(input.cliInput(args, () => {}))).toThrow('role');
});

it('includes every command available to each configured role in focused help', () => {
  const config = loadConfig(file.path);
  for (const role of Object.keys(config.roles)) {
    const entries = help.helpCatalog({ role, config: file.path });
    for (const { name } of commandCatalog) {
      const describe = () => commandHelp(config, role, name, 'example', file.path);
      if (entries.some(entry => entry.name === name)) expect(describe).not.toThrow();
      else expect(describe).toThrow('Command unavailable for configured role');
    }
  }
});
