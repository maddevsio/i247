import * as fs from 'node:fs';
import * as paths from 'node:path';
import * as yaml from 'yaml';
import { expect, it, vi } from 'vitest';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));
import { githubExec } from '../../src/github/github-process.js';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import * as cli from '../../src/cli/cli.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it.each([
  ['unknown key', 'projects.example.ci.invented', (c: ReturnType<typeof configuration>) => Object.assign(c.projects.example.ci, { invented: true })],
  ['unknown variant key', 'projects.example.operational.invented', (c: ReturnType<typeof configuration>) => { c.projects.example.operational = { driver: 'file', path: '.state/operational.yaml', invented: true } as never; }],
  ['wrong type', 'projects.example.ci.runners', (c: ReturnType<typeof configuration>) => Object.assign(c.projects.example.ci, { runners: 'two' })],
  ['dangling role', 'projects.example.githubReadiness.decisions.review.roles[0]', (c: ReturnType<typeof configuration>) => { c.projects.example.githubReadiness!.decisions!.review.roles = ['missing']; }],
  ['missing profile', 'roles.implementer.profile', (c: ReturnType<typeof configuration>) => { c.roles.implementer.profile = 'missing'; }],
  ['bad role path', 'roles.implementer.context[0].path', (c: ReturnType<typeof configuration>) => { c.roles.implementer.context = [{ path: 'missing-role-context.md', why: 'Read implementation guidance' }]; }],
  ['bad path', 'projects.example.context.entry', (c: ReturnType<typeof configuration>) => { c.projects.example.context.entry = 'missing.md'; }],
] as const)('reports actionable text and JSON for %s', async (_name, path, mutate) => {
  const directory = temporaryDirectory('config-check-');
  const previous = process.exitCode;
  try {
    const config = configuration();
    mutate(config);
    const file = paths.join(directory.path, 'config.yaml');
    fs.writeFileSync(file, yaml.stringify(config));
    const output: string[] = [];
    await cli.runCli(['config', 'check', '--config', file, '--format', 'json'], text => output.push(text));
    const result = JSON.parse(output.join(''));
    expect(process.exitCode).toBe(2);
    expect(result.valid).toBe(false);
    expect(result.problems[0]).toMatchObject({ path, problem: expect.any(String), expected: expect.any(String), example: expect.anything() });
    expect(result.problems[0].expected.length).toBeGreaterThan(0);
    output.length = 0;
    await cli.runCli(['config', 'check', '--config', file], text => output.push(text));
    expect(output.join('')).toContain(`${path}:`);
    expect(output.join('')).toContain('; expected:');
    expect(output.join('')).toContain('; example:');
  } finally { process.exitCode = previous; directory.remove(); }
});

it.each(['tests/fixtures/factory.yaml', 'examples/factory.yaml', 'examples/two-target.yaml'])('checks schema-valid controlled/example configuration %s', async path => {
  const output: string[] = [];
  await cli.runCli(['config', 'check', '--config', path, '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output.join(''))).toEqual({ valid: true, problems: [] });
  expect(githubExec).not.toHaveBeenCalled();
  output.length = 0;
  await cli.runCli(['config', 'check', '--config', path], text => output.push(text));
  expect(output.join('')).toContain('Config valid:');
});

it('keeps unexpected filesystem failures diagnostic', () => {
  const directory = temporaryDirectory('config-check-read-');
  try { expect(() => cli.runCli(['config', 'check', '--config', directory.path], () => {})).toThrow('EISDIR'); }
  finally { directory.remove(); }
});

it('checks native options online and names the missing mapping and available options', async () => {
  const native = vi.spyOn(taskFieldsDriver(), 'catalog').mockReturnValue({ field: { id: 'priority', options: [{ id: 'urgent', name: 'Urgent' }] }, types: [] });
  const directory = temporaryDirectory('native-config-');
  const previous = process.exitCode;
  try {
    const config = configuration();
    const output: string[] = [];
    config.projects.example.priorities = [{ name: 'critical', option: 'Critical' }];
    const file = paths.join(directory.path, 'config.json');
    fs.writeFileSync(file, JSON.stringify(config));
    await cli.runCli(['config', 'check', '--config', file, '--project', 'example'], text => output.push(text));
    expect(output.join('')).toContain('Native Priority option Critical missing');
    expect(output.join('')).toContain('Available options: Urgent');
    config.projects.example.priorities = [{ name: 'critical', option: 'Urgent' }];
    fs.writeFileSync(file, JSON.stringify(config));
    output.length = 0;
    await cli.runCli(['config', 'check', '--config', file, '--project', 'example'], text => output.push(text));
    expect(output.join('')).toContain('Native Priority options: Urgent');
  } finally { process.exitCode = previous; native.mockRestore(); directory.remove(); }
});
