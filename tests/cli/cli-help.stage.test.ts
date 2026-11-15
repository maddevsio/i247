import { afterEach, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { withConfigSnapshot } from '../../src/config/config-file.js';
import { runCli } from '../../src/cli/cli.js';
import { cliHelp, helpCatalog } from '../../src/cli/cli-help.js';
import * as status from '../../src/task/task-status.js';
import * as candidate from '../../src/task/task-candidate.js';
import { scopedConfigFile } from '../fixtures/fixture.js';

const config = resolve('config/i247.yaml');
afterEach(() => vi.restoreAllMocks());
it('observes the current task stage for text and JSON help', () => withConfigSnapshot(() => {
  vi.spyOn(status, 'projectTaskStatus').mockReturnValue({} as ReturnType<typeof status.projectTaskStatus>);
  const projection = vi.spyOn(candidate, 'taskCandidate').mockReturnValue({ stage: 'implementation' } as ReturnType<typeof candidate.taskCandidate>);
  const output: string[] = [];
  const args = ['help', '--config', config, '--project', 'i247', '--issue', '547', '--role', 'implementer'];
  runCli(args, text => output.push(text));
  runCli([...args, '--format', 'json'], text => output.push(text));
  expect(JSON.parse(output[1]).commands.map((row: { name: string }) => row.name)).toEqual(['task-start', 'task-impl']);
  expect(output[0]).toContain('i247 task-impl');
  expect(output[0]).not.toContain('i247 briefing ');
  projection.mockReturnValue({ stage: 'review' } as ReturnType<typeof candidate.taskCandidate>);
  expect(helpCatalog({ config, project: 'i247', issue: '547', role: 'reviewer' }).map(row => row.name)).toEqual(['pr-status', 'decide']);
  expect(helpCatalog({ config, project: 'i247', issue: '547', role: 'implementer' })).toEqual([]);
}));
it('retains role help for legacy projects and validates issue selectors', () => {
  const file = scopedConfigFile();
  const values = { config: file.path, project: 'example', role: 'implementer' };
  expect(helpCatalog({ ...values, issue: '8' })).toEqual(helpCatalog(values));
  expect(() => cliHelp('help', { config, role: 'implementer', issue: '8' })).toThrow('requires --project');
  expect(() => cliHelp('help', { ...values, issue: '0' })).toThrow('positive --issue');
});
