import { afterEach, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as tracked from '../../src/config/tracked-config.js';
import * as operational from '../../src/config/operational-store.js';
import * as snapshots from '../../src/config/config-file.js';
import { runCli } from '../../src/cli/cli.js';
import { cliHelp, helpCatalog } from '../../src/cli/cli-help.js';
import * as status from '../../src/task/task-status.js';
import * as candidate from '../../src/task/task-candidate.js';
import { configuration, scopedConfigFile } from '../fixtures/fixture.js';

const file = scopedConfigFile();
const fixture = configuration();
const example = tracked.readTrackedConfig('tests/fixtures/configuration/legacy-bootstrap.yaml');
fixture.workflow = example.workflow;
fixture.githubReadiness!.decisions = example.githubReadiness!.decisions;
delete fixture.githubReadiness!.decisionRoles;
writeFileSync(file.path, JSON.stringify(fixture));
const config = file.path;
afterEach(() => vi.restoreAllMocks());
it('observes the current task stage for text and JSON help', () => snapshots.withConfigSnapshot(async () => {
  const readOperational = vi.spyOn(operational, 'readOperational').mockImplementation(() => { throw new Error('Unexpected live operational read'); });
  vi.spyOn(status, 'projectTaskStatus').mockReturnValue({} as ReturnType<typeof status.projectTaskStatus>);
  const projection = vi.spyOn(candidate, 'taskCandidate').mockReturnValue({ stage: 'implementation' } as ReturnType<typeof candidate.taskCandidate>);
  const output: string[] = [];
  const args = ['help', '--config', config, '--issue', '547', '--role', 'implementer'];
  await runCli(args, text => output.push(text));
  await runCli([...args, '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output[1]) as unknown).toHaveProperty('commands', [
    expect.objectContaining({ name: 'task-start' }),
    expect.objectContaining({ name: 'task-impl' }),
  ]);
  expect(output[0]).toContain('i247 task-impl');
  expect(output[0]).not.toContain('i247 briefing ');
  projection.mockReturnValue({ stage: 'review' } as ReturnType<typeof candidate.taskCandidate>);
  expect(helpCatalog({ config, project: 'example', issue: '547', role: 'reviewer' }).map(row => row.name)).toEqual(['pr-status', 'decide']);
  expect(helpCatalog({ config, project: 'example', issue: '547', role: 'implementer' })).toEqual([]);
  expect(readOperational).not.toHaveBeenCalled();
}));
it('retains role help for legacy projects and validates issue selectors', () => {
  const file = scopedConfigFile();
  const values = { config: file.path, project: 'example', role: 'implementer' };
  expect(helpCatalog({ ...values, issue: '8' })).toEqual(helpCatalog(values));
  expect(() => cliHelp('help', { config, role: 'implementer', issue: '0' })).toThrow('requires a positive --issue');
  expect(() => cliHelp('help', { ...values, issue: '0' })).toThrow('positive --issue');
});
