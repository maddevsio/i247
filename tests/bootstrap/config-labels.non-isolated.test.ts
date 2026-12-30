import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { bootstrapLabels } from '../../src/bootstrap/config-labels.js';
import * as cli from '../../src/cli/cli.js';
import { configuration } from '../fixtures/fixture.js';
import * as tracked from '../../src/config/tracked-config.js';
import * as transport from '../../src/github/process.js';

beforeEach(() => {
  const labels = new Set<string>();
  const mock = vi.spyOn(transport, 'githubExec').mockImplementation((_command, args) => {
    if (args[0] === 'api') return JSON.stringify([...labels].map(name => ({ name })));
    labels.add(args[2]);
    return '';
  });
  onTestFinished(() => mock.mockRestore());
});



it('creates every configured label idempotently with configured colors', () => {
  const project = configuration();
  project.githubReadiness!.stateLabels = { 'needs-update': { name: 'update', color: '123456' } } as never;
  project.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'working', color: 'abcdef' } };
  const labels = bootstrapLabels(project);
  bootstrapLabels(project);
  expect(labels).toEqual(['ready', 'waiting', 'backlog', 'needs-analysis', 'working', 'update']);
  expect(transport.githubExec).toHaveBeenCalledTimes((labels.length + 1) * 2);
  expect(transport.githubExec).toHaveBeenCalledWith('gh', ['label', 'create', 'update', '--repo', 'maddevsio/i247', '--color', '123456', '--force'], expect.anything());
  delete project.githubReadiness!.stateLabels;
  delete project.githubReadiness!.issueStateLabels;
  expect(bootstrapLabels(project)).toHaveLength(4);
  delete project.githubReadiness;
  expect(() => bootstrapLabels(project)).toThrow('readiness contract');
});

it('requires a trusted publishing role and session for the explicit bootstrap command', async () => {
  const readConfig = vi.spyOn(tracked, 'readTrackedConfig').mockReturnValue(configuration());
  onTestFinished(() => readConfig.mockRestore());
  const write = vi.fn<(text: string) => void>();
  const run = (args: string[]) => cli.runCli(['config', 'labels', '--config', 'fixture', ...args], write);
  expect(() => run([])).toThrow('requires --role --session');
  await run(['--role', 'coordinator', '--session', 'director']);
  expect(write).toHaveBeenCalledWith(expect.stringContaining('Configured labels ready'));
});

it('refuses to report provisioning success when a configured label is missing at readback', () => {
  vi.mocked(transport.githubExec).mockReturnValue('[]');
  expect(() => bootstrapLabels(configuration())).toThrow('Configured label readback missing: ready, waiting, backlog, needs-analysis; retry config labels');
});
