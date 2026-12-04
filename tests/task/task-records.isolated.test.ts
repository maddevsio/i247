import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { runCli } from '../../src/cli/cli.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { editing } from '../fixtures/task-edit-fixture.js';

it('edits converted requirements through the CLI without restoring BODY receipts', async () => {
  const scenario = editing();
  const args = ['task-records', '--config', scenario.path, '--role', 'coordinator', '--session', 'root', '--issue', '8'];
  await runCli([...args, '--format', 'json'], text => scenario.output.push(text));
  expect(JSON.parse(scenario.output.at(-1)!)).toEqual({ issue: 8, mode: 'comments', changed: true });
  await runCli(args, text => scenario.output.push(text));
  expect(scenario.output.at(-1)).toBe('Issue #8 uses comments storage\n');
  expect(await scenario.run()).toBeUndefined();
  const edited = scenario.f.issues.get(8)!.body;
  expect(edited).toContain('New requirements.');
  expect(edited).not.toContain('Production metadata');
  expect(projectTaskStatus(scenario.f.config.githubReadiness!, 8)).toMatchObject({
    requirementsCurrent: false, commands: [{ verb: 'task-edit', exit: 0 }],
  });
  expect(() => runCli([...args, '--rollback'], () => {})).toThrow('Accepted requirements text unavailable');
});

it('retains the edit receipt while concurrent description and label changes interrupt the command', async () => {
  const scenario = editing();
  await runCli(['task-records', '--config', scenario.path, '--role', 'coordinator', '--session', 'root', '--issue', '8'], () => {});
  const issue = scenario.f.issues.get(8)!;
  const original = issue.body;
  scenario.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8/comments')) issue.body += '\nConcurrent description edit';
  });
  expect(() => scenario.run()).toThrow('Issue changed during native edit');
  issue.body = original;
  scenario.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) issue.labels.push({ name: 'added-during-readback' });
  });
  expect(() => scenario.run()).toThrow('Task edit readback mismatch');
  scenario.f.afterWrite();
  await scenario.run();
  expect(projectTaskStatus(scenario.f.config.githubReadiness!, 8).commands).toMatchObject([{ verb: 'task-edit', exit: 0 }]);
});

it('retains ownership and blocks stale evidence while an authorized edit repairs missing headings', async () => {
  const scenario = editing();
  const settings = scenario.f.config.githubReadiness!;
  settings.taskSections = ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'];
  writeFileSync(scenario.path, JSON.stringify(scenario.f.config));
  const issue = scenario.f.issues.get(8)!;
  scenario.f.setState({ ...scenario.f.state(), requirements: requirements(issue.body, settings.taskSections) });
  await runCli(['task-records', '--config', scenario.path, '--role', 'coordinator', '--session', 'root', '--issue', '8'], () => {});
  issue.body = issue.body.replace('## Acceptance criteria', '## Notes');
  const status = () => projectTaskStatus(settings, 8);
  const invalid = status();
  expect(invalid).toMatchObject({ owner: 'worker', requirementsCurrent: false });
  expect(invalid.phase).toContain('requirements changed');
  await scenario.run();
  expect(issue.body).toContain('## Acceptance criteria');
  expect(status()).toMatchObject({ owner: 'worker', requirementsCurrent: false, commands: [{ verb: 'task-edit', exit: 0 }] });
});
