import { githubCliState } from '../fixtures/github-cli-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { adrDirectory, adrRecord, saveAdr } from '../fixtures/adr-fixtures.js';
import { runCli } from '../../src/cli/cli.js';

it('task status and specialist briefing show matching active IDs/titles only', () => {
  const { f, dir } = githubCliState;
  f.issues.get(8)!.labels = [{ name: 'area:cli' }];
  const root = adrDirectory();
  saveAdr(root, adrRecord({ id: 'owned-cli', title: 'Owned CLI decision', supersedes: ['retired-cli'] }));
  saveAdr(root, adrRecord({ id: 'retired-cli', status: 'superseded', superseded_by: 'owned-cli' }), 'archived');
  f.config.projects.example.decisions = root;
  const path = join(dir, 'config.yaml');
  writeFileSync(path, stringify(f.config));
  const args = ['--config', path, '--project', 'example', '--issue', '8'];
  let output = '';
  const write = (text: string) => { output = text; };
  runCli(['task-status', ...args, '--format', 'json'], write);
  const expected = [{ id: 'owned-cli', title: 'Owned CLI decision' }];
  expect(JSON.parse(output).adrs).toEqual([...expected].sort((a, b) => a.id.localeCompare(b.id)));
  runCli(['task-status', ...args], write);
  expect(output).toContain('owned-cli — Owned CLI decision');
  for (const role of ['implementer', 'reviewer', 'acceptor']) {
    runCli(['briefing', ...args, '--role', role, '--format', 'json'], write);
    expect(JSON.parse(output).adrs).toEqual([...expected].sort((a, b) => a.id.localeCompare(b.id)));
    runCli(['briefing', ...args, '--role', role], write);
    expect(output).toContain('owned-cli — Owned CLI decision');
    expect(output).not.toContain('## Context');
  }
  f.issues.get(8)!.labels = [{ name: 'area:unknown' }];
  runCli(['task-status', ...args, '--format', 'json'], write);
  expect(JSON.parse(output).adrs).toEqual([]);
  runCli(['briefing', ...args, '--role', 'implementer'], write);
  expect(output).not.toContain('ADR owned-cli');
  expect(() => runCli(['briefing', ...args, '--issue', 'no', '--role', 'implementer'], write)).toThrow('positive');
});
