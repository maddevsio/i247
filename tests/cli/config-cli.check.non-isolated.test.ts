import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { observedWorkflowStage, readWorkflow } from '../../src/config/workflow.js';
import { runConfigCli } from '../../src/cli/config-cli.js';
import { cliInput } from '../../src/cli/cli-input.js';
import * as fs from 'node:fs';
import * as paths from 'node:path';
import * as yaml from 'yaml';
import { expect, it, vi } from 'vitest';
vi.mock('../../src/github/github-process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));
import { githubExec } from '../../src/github/github-process.js';
import * as adoption from '../../src/config/state/config-adoption.js';
import * as schedules from '../../src/schedules/schedule-observations.js';
import * as labels from '../../src/bootstrap/config-labels.js';
import * as fields from '../../src/task-fields/task-fields-driver.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import * as cli from '../../src/cli/cli.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it.each([
  ['unknown key', 'ci.invented', (c: ReturnType<typeof configuration>) => Object.assign(c.ci, { invented: true })],
  ['unknown variant key', 'operational.invented', (c: ReturnType<typeof configuration>) => { c.operational = { driver: 'file', path: '.state/operational.yaml', invented: true } as never; }],
  ['wrong type', 'ci.runners', (c: ReturnType<typeof configuration>) => Object.assign(c.ci, { runners: 'two' })],
  ['dangling role', '$.githubReadiness.decisions.review.roles[0]', (c: ReturnType<typeof configuration>) => { c.githubReadiness!.decisions!.review.roles = ['missing']; }],
  ['missing profile', 'roles.implementer.profile', (c: ReturnType<typeof configuration>) => { c.roles.implementer.profile = 'missing'; }],
  ['bad role path', 'roles.implementer.context[0].path', (c: ReturnType<typeof configuration>) => { c.roles.implementer.context = [{ path: 'missing-role-context.md', why: 'Read implementation guidance' }]; }],
  ['bad path', '$.context.entry', (c: ReturnType<typeof configuration>) => { c.context.entry = 'missing.md'; }],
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
    const result: unknown = JSON.parse(output.join(''));
    expect(process.exitCode).toBe(2);
    expect(result).toHaveProperty('valid', false);
    expect(result).toHaveProperty('problems.0.path', path);
    expect(result).toHaveProperty('problems.0.problem', expect.any(String));
    expect(result).toHaveProperty('problems.0.expected', expect.stringMatching(/./s));
    expect(result).toHaveProperty('problems.0.example', expect.anything());
    output.length = 0;
    await cli.runCli(['config', 'check', '--config', file], text => output.push(text));
    expect(output.join('')).toContain(`${path}:`);
    expect(output.join('')).toContain('; expected:');
    expect(output.join('')).toContain('; example:');
  } finally { process.exitCode = previous; directory.remove(); }
});

const examples = 'examples/config';
const publishedConfigs = fs.readdirSync(examples).filter(name => /\.ya?ml$/.test(name)).map(name => paths.join(examples, name));
it.each(['tests/fixtures/factory.yaml', 'i247.bootstrap.yaml', ...publishedConfigs])('checks schema-valid controlled/example configuration %s', async path => {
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
    config.priorities = [{ name: 'critical', option: 'Critical' }];
    const file = paths.join(directory.path, 'config.json');
    fs.writeFileSync(file, JSON.stringify(config));
    await cli.runCli(['config', 'check', '--native', '--config', file], text => output.push(text));
    expect(output.join('')).toContain('Native Priority option Critical missing');
    expect(output.join('')).toContain('Available options: Urgent');
    config.priorities = [{ name: 'critical', option: 'Urgent' }];
    fs.writeFileSync(file, JSON.stringify(config));
    output.length = 0;
    await cli.runCli(['config', 'check', '--native', '--config', file], text => output.push(text));
    expect(output.join('')).toContain('Native Priority options: Urgent');
  } finally { process.exitCode = previous; native.mockRestore(); directory.remove(); }
});

it.each(['check', 'status', 'labels'])('refuses the retired project selector before config %s effects', async command => {
  const fixture = scopedConfigFile();
  const effects = [vi.spyOn(adoption, 'adoptionReport'), vi.spyOn(schedules, 'scheduleStatus'),
    vi.spyOn(labels, 'bootstrapLabels'), vi.spyOn(fields, 'taskFieldsDriver')];
  try {
    await expect(async () => cli.runCli(['config', command, '--config', fixture.path, '--project', 'other'], () => {}))
      .rejects.toThrow("Unknown option '--project'");
    effects.forEach(effect => expect(effect).not.toHaveBeenCalled());
  } finally { vi.restoreAllMocks(); }
});

it('keeps config status local without an optional project assertion', () => {
  const fixture = scopedConfigFile();
  const output: string[] = [];
  runConfigCli(cliInput(['config', 'status', '--config', fixture.path, '--format', 'json'], text => output.push(text), true));
  expect(JSON.parse(output.join(''))).toHaveProperty('schedules');
  expect(githubExec).not.toHaveBeenCalled();
});

it('refuses config check without a selected file before reading configuration', () => {
  expect(() => runConfigCli(cliInput(['config', 'check'], vi.fn()))).toThrow('config requires --config');
});


it.each([
  ['batch-with-acceptance', 'acceptance'],
  ['project-merge-with-periodic-report', 'delivery'],
])('projects and renders the configured coordinator route for %s', async (id, afterReview) => {
  const file = paths.join(examples, id + '.yaml');
  const config = readTrackedConfig(file);
  const output: string[] = [];
  await cli.runCli(['briefing', '--config', file, '--role', 'coordinator', '--section', 'startup:Workflow route'], text => output.push(text));
  expect(output.join('')).toContain('coordinator is standalone');
  expect(output.join('')).toContain('implementer delegates from coordinator');
  expect(output.join('')).toContain('Assign an eligible READY issue to an implementer.');
  expect(output.join('')).toContain('review when Candidate recorded');
  expect(output.join('')).toContain('ci when Current-base CI refresh is required');
  const route = readWorkflow(config, config);
  const evidence = new Set<string>();
  const stage = (delivered = false) => observedWorkflowStage(route, row => evidence.has(row.id), delivered);
  expect(stage()).toBe('implementation');
  evidence.add('TASK-IMPL');
  expect(stage()).toBe('review');
  evidence.add('TASK-REVIEW');
  evidence.add('TASK-CHECK');
  expect(stage()).toBe(afterReview);
  evidence.add('TASK-ACCEPT');
  expect(stage()).toBe('delivery');
  expect(stage(true)).toBe('done');
});
