import { nativeGithubFixture } from '../fixtures/native-github-fixture.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';

const fixtureFile = scopedConfigFile();

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

beforeEach(() => {
  const native = nativeGithubFixture('maddevsio/i247'); native.add(8);
  vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    if (args?.includes('graphql')) {
      const request = readGithubInput(options, githubGraphqlInputSchema); return JSON.stringify({ data: native.respond(request.query, request.variables) });
    }
    expect(args).not.toContain('PATCH');
    const endpoint = String(args![1]);
    const number = Number(endpoint.match(/issues\/(\d+)/)![1]);
    return JSON.stringify(endpoint.includes('/comments') ? [] : {
      number, title: 'Unassigned slice', body: 'No assignment', state: 'open',
      html_url: `https://github.com/maddevsio/i247/issues/${number}`,
      updated_at: '2026-11-10T20:00:00Z', labels: [{ name: 'ready' }],
    });
  });
});

it('renders compact read-only task Markdown through the CLI using controlled GitHub observations', async () => {
  const output: string[] = [];
  await runCli(['--config', fixtureFile.path, '--issue', '8', '--format', 'markdown', 'task-status'], value => output.push(value));
  expect(output).toHaveLength(1);
  expect(output[0].startsWith('#8 open · owner Unassigned')).toBe(true);
  expect(output[0]).toContain('phase: ❔ unknown');
  expect(execFileSync).toHaveBeenCalled();
});

it('exposes brief as text through the public task command and retains full JSON', async () => {
  const output: string[] = [];
  const args = ['--config', fixtureFile.path, '--issue', '8'];
  await runCli([...args, '--format', 'brief', 'task-status'], value => output.push(value));
  expect(output[0]).toContain('next: not a factory task: Expected section 1');
  expect(output[0]).not.toContain('null');
  await runCli([...args, '--format', 'json', 'task-status'], value => output.push(value));
  expect(JSON.parse(output[1])).toHaveProperty('assignmentHistory');
});
