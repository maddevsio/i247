import { useGithubCliFixture } from '../fixtures/github-cli-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { adrDirectory, adrRecord, saveAdr } from '../fixtures/adr-fixtures.js';
import { runCli } from '../../src/cli/cli.js';

const { githubCliState } = useGithubCliFixture();

it('task status and specialist briefing show matching active IDs/titles only', async () => {
  const { f, dir } = githubCliState;
  f.issues.get(8)!.labels = [{ name: 'area:cli' }];
  const root = adrDirectory();
  saveAdr(root, adrRecord({ id: 'owned-cli', title: 'Owned CLI decision', supersedes: ['retired-cli'] }));
  saveAdr(root, adrRecord({ id: 'retired-cli', status: 'superseded', superseded_by: 'owned-cli' }), 'archived');
  f.config.decisions = root;
  const path = join(dir, 'config.yaml');
  writeFileSync(path, stringify(f.config));
  const args = ['--config', path, '--issue', '8'];
  let output = '';
  const write = (text: string) => { output = text; };
  await runCli(['task-status', ...args, '--format', 'json'], write);
  const expected = [{ id: 'owned-cli', title: 'Owned CLI decision' }];
  expect(JSON.parse(output) as unknown).toHaveProperty(['adrs'], [...expected].sort((a, b) => a.id.localeCompare(b.id)));
  await runCli(['task-status', ...args], write);
  expect(output).toContain('owned-cli — Owned CLI decision');
  for (const [role, alias] of [['implementer', 'worker'], ['reviewer', 'reviewer'], ['acceptor', 'acceptor']] as const) {
    await runCli(['briefing', ...args, '--role', role, '--format', 'json'], write);
    expect(JSON.parse(output) as unknown).toHaveProperty(['alias'], alias);
    expect(JSON.parse(output) as unknown).toHaveProperty(['adrs'], [...expected].sort((a, b) => a.id.localeCompare(b.id)));
    await runCli(['briefing', ...args, '--role', role], write);
    expect(output).not.toContain('owned-cli — Owned CLI decision');
    await runCli(['briefing', ...args, '--role', role, '--section', 'adrs'], write);
    expect(JSON.parse(output)).toEqual(expected);
    expect(output).not.toContain('## Context');
    await runCli(['briefing', ...args, '--role', role, '--section', 'all'], write);
    expect(output).toContain('ADR owned-cli — Owned CLI decision');
  }
  const state = f.state();
  state.decisionAssignments = [{ ...state.assignment!, role: 'reviewer', owner: 'reviewer-8-c2-2', workCycle: 2, active: false }];
  f.setState(state);
  await runCli(['briefing', ...args, '--role', 'reviewer', '--format', 'json'], write);
  expect(JSON.parse(output) as unknown).toHaveProperty(['alias'], 'reviewer');
  state.decisionAssignments[0].active = true;
  f.setState(state);
  await runCli(['briefing', ...args, '--role', 'reviewer', '--format', 'json'], write);
  expect(JSON.parse(output) as unknown).toHaveProperty(['alias'], 'reviewer-8-c2-2');
  state.assignment = null;
  f.setState(state);
  await runCli(['briefing', ...args, '--role', 'implementer', '--format', 'json'], write);
  expect(JSON.parse(output) as unknown).toHaveProperty(['alias'], 'implementer');
  f.issues.get(8)!.labels = [{ name: 'area:unknown' }];
  await runCli(['task-status', ...args, '--format', 'json'], write);
  expect(JSON.parse(output) as unknown).toHaveProperty(['adrs'], []);
  await runCli(['briefing', ...args, '--role', 'implementer'], write);
  expect(output).not.toContain('ADR owned-cli');
  expect(() => runCli(['briefing', ...args, '--issue', 'no', '--role', 'implementer'], write)).toThrow('positive');
});
