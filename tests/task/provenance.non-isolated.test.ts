import { expect, it } from 'vitest';
import * as files from 'node:fs';
import { editing, template } from '../fixtures/task-edit-fixture.js';
import { runCli } from '../../src/cli/cli.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';

it('validates edit provenance before writes and emits exactly one line in JSON and persisted output', async () => {
  const s = editing();
  files.writeFileSync(s.input, template.replace('New requirements.', 'Found in: #11\nNew requirements.'));
  expect(() => s.run(['--found-in', '#11'])).toThrow('Input line "Found in: #11": the tool writes');
  expect(() => s.run(['--found-in', '#11,#8'])).toThrow('one finding');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  files.writeFileSync(s.input, template);
  await s.run(['--found-in', '#11', '--dry-run', '--format', 'json']);
  expect(githubBodySchema.parse(JSON.parse(s.output[0])).body.match(/^Found in:/gm)).toHaveLength(1);
  await s.run(['--found-in', '#11', '--format', 'json']);
  expect(s.f.issues.get(8)!.body.match(/^Found in:/gm)).toHaveLength(1);
  expect(githubBodySchema.parse(JSON.parse(s.output[1])).body).toContain('Found in: #11');
});

it.each(['task-new', 'task-edit'])('documents generated headers in %s help', async command => {
  const output: string[] = [];
  await runCli([command, '--help'], text => output.push(text));
  expect(output[0]).toContain('--found-in');
  expect(output[0]).toContain('tool writes Found in:');
  expect(output[0]).toContain('execution status and production metadata');
  expect(output[0]).toContain('omit these headers from input');
});
it('keeps metadata-only provenance edits idempotent across identical retries', async () => {
  const s = editing();
  files.writeFileSync(s.input, JSON.stringify({ issue: '8', state: 'auto', 'found-in': '#11' }));
  const args = ['task-edit', '--config', s.path, '--role', 'coordinator', '--session', 'root', '--format', 'json', '--input', s.input];
  await runCli(args, text => s.output.push(text));
  const body = s.f.issues.get(8)!.body;
  await runCli(args, text => s.output.push(text));
  expect(s.f.issues.get(8)!.body).toBe(body);
  expect(githubBodySchema.parse(JSON.parse(s.output[1])).body.match(/^Found in:/gm)).toHaveLength(1);
});

it.each(['    Found in: #11', '```text\nFound in: #11\n```', 'Example:\nFound in: #11'])('preserves edit examples: %s', async example => {
  const s = editing();
  files.writeFileSync(s.input, template.replace('New requirements.', example + '\nNew requirements.'));
  await s.run(['--found-in', '#11', '--format', 'json']);
  const body = githubBodySchema.parse(JSON.parse(s.output[0])).body;
  expect(body).toContain('Found in: #11\n\n' + example);
});
