import { config, directory } from './capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../src/cli.js';

it('provides a concise authorized CLI command with JSON only and no database', async () => {
  const path = join(directory, 'factory.yaml');
  writeFileSync(path, stringify(config));
  const output: string[] = [];
  const args = ['--config', path, '--role', 'coordinator', '--session', 'capacity-operator'];
  await cli.runCli(['--format', 'json', ...args, 'capacity'], value => { output.push(value); });
  await cli.runCli(['--format', 'json', ...args, '--project', 'example', 'capacity'], value => output.push(value));
  expect(JSON.parse(output[1])).toMatchObject({ source: 'command', cached: true });
  expect(JSON.parse(output[0])).toMatchObject({ source: 'command', products: [{ product: 'codex' }] });
  await cli.runCli([...args, 'capacity'], value => output.push(value));
  expect(output.at(-1)).toContain('capacity available');
  for (const identity of [[], ['--role', 'coordinator'], ['--session', 'reader']]) {
    await cli.runCli(['capacity', '--config', path, '--format', 'json', ...identity], value => output.push(value));
    expect(JSON.parse(output.at(-1)!)).toMatchObject({ source: 'command', products: [{ product: 'codex' }] });
  }
  for (const invalid of [[], [...args, '--db', '', 'capacity'], [...args, 'capacity', 'extra']]) {
    expect(() => cli.runCli(invalid.length === 0 ? ['capacity'] : invalid, () => {})).toThrow('capacity requires');
  }
  expect(() => cli.runCli(['--format', 'json', '--config', path, '--role', 'implementer', '--session', 'worker', 'capacity'], () => {})).toThrow('Forbidden');
});
