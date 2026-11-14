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
  const expected = [{ id: 'compiled-launcher-with-revision-bound-build-freshness', title: 'Compiled launcher with revision-bound build freshness' }, { id: 'slug-adr-identifiers', title: 'Slug ADR identifiers' }, { id: 'i247-cli', title: 'i247 CLI with repository Make targets' }, { id: 'flags-and-json', title: 'Flags and JSON input with text and JSON output' }, { id: 'allow-t3-cli-message-delivery', title: 'Allow T3 CLI message delivery' }, { id: 'explain-tool-authorship', title: 'Explain what tools and agents each write' }, { id: 'long-commands-report-progress', title: 'Long commands report progress' }, { id: 'queue-and-urgent-steer-preserve-role-communication-guidance', title: 'Queue and urgent steer preserve role communication guidance' }];
  expect(JSON.parse(output).adrs).toEqual([...expected].sort((a, b) => a.id.localeCompare(b.id)));
  runCli(['task-status', ...args], write);
  expect(output).toContain('i247-cli — i247 CLI');
  for (const role of ['implementer', 'reviewer', 'acceptor']) {
    runCli(['briefing', ...args, '--role', role, '--format', 'json'], write);
    expect(JSON.parse(output).adrs).toEqual([...expected].sort((a, b) => a.id.localeCompare(b.id)));
    runCli(['briefing', ...args, '--role', role], write);
    expect(output).toContain('i247-cli — i247 CLI');
    expect(output).not.toContain('## Context');
  }
  f.issues.get(8)!.labels = [{ name: 'area:unknown' }];
  runCli(['task-status', ...args, '--format', 'json'], write);
  expect(JSON.parse(output).adrs).toEqual([]);
  runCli(['briefing', ...args, '--role', 'implementer'], write);
  expect(output).not.toContain('ADR i247-cli');
  expect(() => runCli(['briefing', ...args, '--issue', 'no', '--role', 'implementer'], write)).toThrow('positive');
});
