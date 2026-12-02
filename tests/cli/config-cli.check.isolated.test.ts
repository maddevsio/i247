import { runConfigCli } from '../../src/cli/config-cli.js';
import { cliInput } from '../../src/cli/input.js';
import * as fs from 'node:fs';
import * as paths from 'node:path';
import * as yaml from 'yaml';
import { expect, it, vi } from 'vitest';
vi.mock('../../src/github/process.js', () => ({ githubExec: vi.fn(() => { throw new Error('Unexpected GitHub access'); }) }));
import { githubExec } from '../../src/github/process.js';
import * as adoption from '../../src/config/state/config-adoption.js';
import * as schedules from '../../src/schedules/schedule-observations.js';
import * as labels from '../../src/bootstrap/config-labels.js';
import * as fields from '../../src/task-fields/driver.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { taskFieldsDriver } from '../../src/task-fields/driver.js';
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

const examples = fs.readdirSync('examples/config').filter(name => /\.ya?ml$/.test(name))
  .map(name => paths.join('examples/config', name));

it.each(['tests/fixtures/factory.yaml', 'i247.bootstrap.yaml', 'i247.yaml', ...examples])('checks schema-valid controlled/example configuration %s', async path => {
  const output: string[] = [];
  await cli.runCli(['config', 'check', '--config', path, '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output.join(''))).toEqual({ valid: true, problems: [] });
  expect(githubExec).not.toHaveBeenCalled();
  output.length = 0;
  await cli.runCli(['config', 'check', '--config', path], text => output.push(text));
  expect(output.join('')).toContain('Config valid:');
});

it.each([
  ['githubReadiness.issueStateLabels.in-progress', undefined, 'githubReadiness.issueStateLabels.in-progress.name'],
  ['tasks.maxActive', undefined],
  ['delivery.carryCiAcrossCleanBaseMerge', true],
  ['t3.management.params.issue', 42],
  ['roles.supervisor.sensors', ['unknown-sensor']],
  ['roles.coordinator.sensors', ['message-load']],
  ['workflow.management.schedules.supervision.session', 'separate'],
  ['workflow.stages.ci.transitions.1.to', 'review'],
  ['workflow.stages.delivery.transitions.1.to', 'delivery'],
  ['workflow.stages.review.transitions.1.to', 'ci'],
  ['workflow.stages.implementation.transitions.0.to', 'acceptance', 'workflow.stages.acceptance.requires'],
] as const)('rejects an unusable declarative setting at %s', async (key, value, diagnostic?: string) => {
  const dir = temporaryDirectory('declarative-config-check-');
  const previous = process.exitCode;
  try {
    const doc = yaml.parseDocument(fs.readFileSync('i247.yaml', 'utf8'));
    doc.set('context', {});
    for (const role of ['implementer', 'reviewer', 'acceptor']) doc.deleteIn(['roles', role, 'context']);
    const path = key.split('.').map(segment => /^\d+$/.test(segment) ? Number(segment) : segment);
    if (value === undefined) doc.deleteIn(path);
    else doc.setIn(path, value);
    const file = paths.join(dir.path, 'i247.yaml');
    fs.writeFileSync(file, String(doc));
    const output: string[] = [];
    await cli.runCli(['config', 'check', '--config', file, '--format', 'json'], line => output.push(line));
    let expected = diagnostic ?? key.replace(/\.transitions\.(\d+)\./, '.transitions[$1].');
    if (key.endsWith('.sensors')) expected += '[0]';
    if (key.endsWith('.session')) expected = 'roles.supervisor.sensors';
    expect(JSON.parse(output.join(''))).toMatchObject({ valid: false });
    expect(JSON.parse(output.join(''))).toHaveProperty('problems.0.path', expect.stringContaining(expected));
    expect(JSON.parse(output.join(''))).toHaveProperty('problems.0.expected', expect.stringMatching(/./));
  } finally { process.exitCode = previous; dir.remove(); }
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
