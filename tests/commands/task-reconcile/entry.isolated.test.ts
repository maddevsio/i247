import { args, verbState } from '../../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';
import { projectTaskStatus } from '../../../src/task/task-status.js';

it.each(['text', 'json'])('reconciles changed requirements through the registered CLI with %s output', async format => {
  const output: string[] = [];
  const write = (text: string) => output.push(text);
  const command = [...args, '--format', format, 'task-reconcile'];
  const settings = { ...verbState.f.config.githubReadiness!, installation: verbState.f.config };
  const original = verbState.f.state();
  expect(() => runCli(command, write)).toThrow('Requirements have not changed');
  expect(output).toEqual([]);

  verbState.f.issues.get(8)!.body += '\nRequirements refined by the owner.\n';
  expect(projectTaskStatus(settings, 8).requirementsCurrent).toBe(false);
  const foreign = command.map((value, index) => index === command.indexOf('--session') + 1 ? 'another-worker' : value);
  expect(() => runCli(foreign, write)).toThrow('Current owned assignment required');
  expect(verbState.f.state().requirements).toEqual({ algorithm: 'sha256', hash: original.requirements.hash });

  await runCli(command, write);
  const reconciled = verbState.f.state();
  expect(reconciled.requirements.hash).not.toBe(original.requirements.hash);
  expect(reconciled.requirements.snapshot).toContain('Requirements refined by the owner.');
  expect(reconciled.requirementsHistory).toContainEqual({ requirements: { algorithm: 'sha256', hash: original.requirements.hash } });
  expect(reconciled.assignment).toEqual(original.assignment);
  expect(projectTaskStatus(settings, 8).requirementsCurrent).toBe(true);
  expect(output).toHaveLength(1);
  if (format === 'json') expect(JSON.parse(output[0])).toMatchObject({ command: 'task-reconcile', result: { status: 'recorded' } });
  else expect(output[0]).toMatch(/^next: [^\n]+\n$/);
});
