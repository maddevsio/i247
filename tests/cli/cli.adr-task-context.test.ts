import { githubCliState } from '../fixtures/github-cli-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';

it('task status and specialist briefing show matching active IDs/titles only', () => {
  const { f, dir } = githubCliState;
  f.issues.get(8)!.labels = [{ name: 'area:cli' }];
  f.config.projects.example.decisions = join(process.cwd(), 'docs/adr');
  const path = join(dir, 'config.yaml');
  writeFileSync(path, stringify(f.config));
  const args = ['--config', path, '--project', 'example', '--issue', '8'];
  let output = '';
  const write = (text: string) => { output = text; };
  runCli(['task-status', ...args, '--format', 'json'], write);
  const expected = [{ id: '0006', title: 'i247 CLI with repository Make targets' }, { id: '0007', title: 'Flags and JSON input with text and JSON output' }, { id: '0012', title: 'Defer T3 CLI integration' }, { id: '0016', title: 'Explain what tools and agents each write' }, { id: '0025', title: 'Long commands report progress' }, { id: '0030', title: 'Role briefings own communication rules and configured channel languages' }, { id: '0034', title: 'Compiled launcher with revision-bound build freshness' }];
  expect(JSON.parse(output).adrs).toEqual(expected);
  runCli(['task-status', ...args], write);
  expect(output).toContain('0006 — i247 CLI');
  for (const role of ['implementer', 'reviewer', 'acceptor']) {
    runCli(['briefing', ...args, '--role', role, '--format', 'json'], write);
    expect(JSON.parse(output).adrs).toEqual(expected);
    runCli(['briefing', ...args, '--role', role], write);
    expect(output).toContain('0006 — i247 CLI');
    expect(output).not.toContain('## Context');
  }
  f.issues.get(8)!.labels = [{ name: 'area:unknown' }];
  runCli(['task-status', ...args, '--format', 'json'], write);
  expect(JSON.parse(output).adrs).toEqual([]);
  runCli(['briefing', ...args, '--role', 'implementer'], write);
  expect(output).not.toContain('ADR 0006');
  expect(() => runCli(['briefing', ...args, '--issue', 'no', '--role', 'implementer'], write)).toThrow('positive');
});
